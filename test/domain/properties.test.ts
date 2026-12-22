import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { Category, ClinicalEvent, Projection, Stage } from '../../src/domain/types.ts';
import { at, officialDay, WINDOW } from './helpers.ts';

const PATIENTS = ['P', 'Q', 'R'] as const;
const START = at('08:00');
/** Los saltos de 61 minutos hacen que se crucen objetivos, escalamientos y la pausa de saturación. */
const LAST = START + 12 * 61;

type Content =
  | { kind: 'arrival' | 'discharge' | 'hospitalization' }
  | { kind: 'triage'; category: Category }
  | { kind: 'care_start'; box: string };

const content: fc.Arbitrary<Content> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Content>({ kind: 'arrival' }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('triage' as const),
      category: fc.constantFrom<Category[]>(1, 2, 3, 4, 5),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('care_start' as const),
      box: fc.constantFrom('BOX-1', 'BOX-2'),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Content>({ kind: 'discharge' }) },
  { weight: 1, arbitrary: fc.constant<Content>({ kind: 'hospitalization' }) },
);

const minute = fc.oneof(
  { weight: 5, arbitrary: fc.integer({ min: START, max: START + 6 }) },
  { weight: 5, arbitrary: fc.integer({ min: 0, max: 12 }).map((hours) => START + hours * 61) },
  { weight: 1, arbitrary: fc.constantFrom(WINDOW.from - 1, WINDOW.to + 1) },
);

/** Pocos minutos y pocas personas, para que abunden los choques. Los identificadores no se repiten. */
const events: fc.Arbitrary<ClinicalEvent[]> = fc
  .array(fc.record({ content, at: minute, patientId: fc.constantFrom(...PATIENTS) }), {
    minLength: 1,
    maxLength: 24,
  })
  .chain((drafts) =>
    fc
      .shuffledSubarray(
        drafts.map((_, index) => `E${index}`),
        { minLength: drafts.length },
      )
      .map((ids) =>
        drafts.map(({ content: detail, ...draft }, index) => ({
          id: ids[index] ?? '',
          ...draft,
          ...detail,
        })),
      ),
  );

const project = (list: readonly ClinicalEvent[]) => engine.project(RULES, WINDOW, list);

const ingestAll = (list: readonly ClinicalEvent[]) =>
  list.reduce(
    (projection, event) => engine.ingest(projection, event).projection,
    engine.empty(RULES, WINDOW),
  );

const STAGES: readonly Stage[] = ['arrived', 'waiting', 'in_care', 'discharged', 'hospitalized'];

/** Etapas completadas por una persona, contando sus visitas anteriores. */
const progress = (projection: Projection, patientId: string): number => {
  const episode = engine.currentEpisode(projection, patientId);
  if (!episode) return 0;
  return (episode.number - 1) * 4 + Math.min(STAGES.indexOf(episode.stage), 3) + 1;
};

const check = <T>(property: fc.IProperty<T>) => fc.assert(property, { numRuns: 1_000 });

describe('el orden de recepción no importa', () => {
  test('la jornada oficial da el mismo resultado en 200 órdenes al azar', () => {
    const day = officialDay();
    const expected = project(day);
    const facts = engine.factsAt(expected, WINDOW.to);
    fc.assert(
      fc.property(fc.shuffledSubarray(day, { minLength: day.length }), (shuffled) => {
        const projection = project(shuffled);
        expect(projection).toEqual(expected);
        expect(engine.factsAt(projection, WINDOW.to)).toEqual(facts);
      }),
      { numRuns: 200 },
    );
  });

  test('recibir de a uno, en cualquier orden, equivale a rehacer todo', () => {
    check(
      fc.property(events, (list) => {
        const projection = ingestAll(list);
        expect(projection).toEqual(project([...list].reverse()));
        // El orden de los rechazos también es parte del resultado y la igualdad de Map no lo mira.
        expect([...projection.rejections.keys()]).toEqual(
          projection.events.filter(({ id }) => projection.rejections.has(id)).map(({ id }) => id),
        );
      }),
    );
  });

  test('repetir cualquier evento no cambia nada', () => {
    check(
      fc.property(events, (list) => {
        const projection = ingestAll(list);
        for (const event of list) {
          expect(engine.ingest(projection, event)).toMatchObject({
            outcome: 'duplicate',
            conflict: false,
            reason: projection.rejections.get(event.id) ?? null,
          });
        }
        expect(ingestAll([...list, ...list])).toEqual(projection);
      }),
    );
  });
});

/** Recorre la recepción de a uno y entrega la proyección antes y después de cada evento. */
const eachStep = (
  list: readonly ClinicalEvent[],
  step: (
    before: Projection,
    result: ReturnType<typeof engine.ingest>,
    event: ClinicalEvent,
  ) => void,
) => {
  let before = engine.empty(RULES, WINDOW);
  for (const event of list) {
    const result = engine.ingest(before, event);
    step(before, result, event);
    before = result.projection;
  }
};

describe('extender el turno', () => {
  test('deja lo mismo que si lo posterior al fin nunca hubiera llegado', () => {
    check(
      fc.property(events, events, (before, after) => {
        const to = WINDOW.to + 720;
        const window = { ...WINDOW, to };
        const later = after.map((event) => ({ ...event, id: `${event.id}-2` }));
        const missed = before.filter(({ at }) => at > WINDOW.to).map(({ id }) => id);
        const projection = later.reduce(
          (current, event) => engine.ingest(current, event).projection,
          engine.extendTo(ingestAll(before), to),
        );
        expect(projection).toEqual(
          engine.project(RULES, window, [...later, ...before], [], missed),
        );
        const onTime = before.filter(({ id }) => !missed.includes(id));
        const clean = engine.project(RULES, window, [...onTime, ...later]);
        expect(projection.episodes).toEqual(clean.episodes);
        expect(projection.saturationAlerts).toEqual(clean.saturationAlerts);
      }),
    );
  });
});

describe('anular un evento', () => {
  /** Lo que se ve de una proyección, sin la lista de todo lo recibido. */
  const seen = ({ episodes, rejections, saturationAlerts }: Projection) => ({
    episodes,
    rejections,
    saturationAlerts,
  });

  test('deja lo mismo que si nunca hubiera llegado, también con lo que llegue después', () => {
    check(
      fc.property(events, fc.nat(23), fc.nat(23), (list, target, cut) => {
        const { id } = list[target % list.length] ?? { id: '' };
        const known = list.slice(0, Math.max(1, cut % list.length));
        const rest = list.slice(known.length);
        const without = project(list.filter((event) => event.id !== id));
        const early = rest.reduce(
          (projection, event) => engine.ingest(projection, event).projection,
          engine.annul(project(known), id),
        );
        for (const annulled of [engine.annul(project(list), id), early]) {
          expect(seen(annulled)).toEqual(seen(without));
          expect(engine.factsAt(annulled, LAST)).toEqual(engine.factsAt(without, LAST));
          expect(annulled.events).toHaveLength(list.length);
        }
      }),
    );
  });
});

describe('agregar un evento', () => {
  test('nunca hace retroceder a nadie y no toca a las demás personas', () => {
    check(
      fc.property(events, (list) => {
        eachStep(list, (before, { projection }, event) => {
          expect(progress(projection, event.patientId)).toBeGreaterThanOrEqual(
            progress(before, event.patientId),
          );
          for (const patientId of PATIENTS.filter((id) => id !== event.patientId)) {
            expect(projection.episodes.get(patientId)).toEqual(before.episodes.get(patientId));
          }
        });
      }),
    );
  });

  test('informa exactamente qué otros eventos cambiaron de situación', () => {
    check(
      fc.property(events, (list) => {
        eachStep(list, (before, result, event) => {
          const ids = new Set([...before.rejections.keys(), ...result.invalidated]);
          for (const id of result.reconsidered) expect(ids.delete(id)).toBe(true);
          if (result.outcome === 'rejected') ids.add(event.id);
          expect(new Set(result.projection.rejections.keys())).toEqual(ids);
          expect(result.reason).toBe(result.projection.rejections.get(event.id) ?? null);
        });
      }),
    );
  });

  test('una clave de hecho conserva siempre el mismo contenido', () => {
    check(
      fc.property(events, (list) => {
        const contents = new Map<string, unknown>();
        eachStep(list, (_, { projection }) => {
          const facts = engine.factsAt(projection, WINDOW.to);
          expect(new Set(facts.map(({ key }) => key)).size).toBe(facts.length);
          for (const fact of facts) {
            // El conteo de una saturación sí puede cambiar: queda como se registró primero.
            if (fact.type === 'saturation') continue;
            expect(fact).toEqual(contents.get(fact.key) ?? fact);
            contents.set(fact.key, fact);
          }
        });
      }),
    );
  });
});

describe('nadie desaparece', () => {
  test('toda llegada aceptada está en un solo lugar', () => {
    check(
      fc.property(events, (list) => {
        const projection = project(list);
        const queued = engine.queueAt(projection, WINDOW.to).map(({ patientId }) => patientId);
        for (const patientId of PATIENTS) {
          const arrived = projection.events.some(
            (event) =>
              event.kind === 'arrival' &&
              event.patientId === patientId &&
              !projection.rejections.has(event.id),
          );
          const episode = engine.currentEpisode(projection, patientId);
          expect(episode !== null).toBe(arrived);
          expect(queued.filter((id) => id === patientId)).toHaveLength(
            episode?.stage === 'waiting' ? 1 : 0,
          );
        }
      }),
    );
  });

  test('toda llegada rechazada posterior al último evento aceptado está a la vista', () => {
    check(
      fc.property(events, (list) => {
        const projection = project(list);
        const unresolved = engine.unresolved(projection).map(({ patientId }) => patientId);
        for (const patientId of PATIENTS) {
          const own = projection.events.filter(
            (event) =>
              event.patientId === patientId &&
              projection.rejections.get(event.id) !== 'outside_window',
          );
          // Un inicio de atención, aunque se rechace, dice que ya no espera.
          const last = own.findLastIndex(
            ({ id, kind }) => !projection.rejections.has(id) || kind === 'care_start',
          );
          const hidden = own.slice(last + 1).some(({ kind }) => kind === 'arrival');
          const stage = engine.currentEpisode(projection, patientId)?.stage;
          if (hidden && stage !== 'arrived' && stage !== 'waiting') {
            expect(unresolved).toContain(patientId);
          }
        }
      }),
    );
  });

  test('llegar y tener triage después de la última atención siempre deja a la vista', () => {
    let found = 0;
    check(
      fc.property(events, (list) => {
        const projection = project(list);
        const queued = engine.queueAt(projection, WINDOW.to).map(({ patientId }) => patientId);
        const unresolved = engine.unresolved(projection).map(({ patientId }) => patientId);
        for (const patientId of PATIENTS) {
          const own = projection.events.filter(
            (event) =>
              event.patientId === patientId &&
              projection.rejections.get(event.id) !== 'outside_window',
          );
          const attendedAt = own.findLast(({ kind }) => kind === 'care_start')?.at ?? -1;
          const arrival = own.find(({ kind, at }) => kind === 'arrival' && at > attendedAt);
          if (!arrival) continue;
          const triaged = own.some(({ kind, at }) => kind === 'triage' && at >= arrival.at);
          // Si la llegada valió y el triage era anterior a ella, espera un triage nuevo.
          const stage = engine.currentEpisode(projection, patientId)?.stage;
          if (!triaged || stage === 'arrived') continue;
          found += 1;
          expect([...queued, ...unresolved]).toContain(patientId);
        }
      }),
    );
    expect(found).toBeGreaterThan(100);
  });

  test('toda llegada dentro de la ventana encuentra su episodio', () => {
    check(
      fc.property(events, (list) => {
        const projection = project(list);
        for (const event of list) {
          const reason = projection.rejections.get(event.id);
          if (event.kind !== 'arrival' || reason === 'outside_window') continue;
          const episode = engine.episodeOf(projection, event.id);
          expect(episode?.patientId).toBe(event.patientId);
          expect(episode?.arrivedAt).toBeLessThanOrEqual(event.at);
          if (reason === undefined) expect(episode?.arrivalId).toBe(event.id);
          else expect(episode?.closedAt ?? event.at).toBeGreaterThanOrEqual(event.at);
        }
      }),
    );
  });
});

describe('consultar', () => {
  test('una hora pasada da lo mismo que si no hubiera llegado nada después', () => {
    check(
      fc.property(events, (list) => {
        const complete = project(list);
        for (let time = START; time <= LAST; time += 61) {
          const past = project(list.filter((event) => event.at <= time));
          expect(engine.queueAt(complete, time)).toEqual(engine.queueAt(past, time));
          const known = (projection: Projection) =>
            engine.factsAt(projection, time).filter(({ type }) => type !== 'rejection');
          expect(known(complete)).toEqual(known(past));
        }
      }),
    );
  });

  test('la saturación cuenta a los mismos que muestra la cola a esa hora', () => {
    // Sin pausa ni umbral queda una alerta por evaluación; la última de un minuto es su conteo final.
    const saturation = { category: 3, threshold: 0, cooldown: 0 } as const;
    const rules = { ...RULES, saturation };
    check(
      fc.property(events, (list) => {
        const received = list.reduce(
          (projection, event) => engine.ingest(projection, event).projection,
          engine.empty(rules, WINDOW),
        );
        for (const time of new Set(list.map((event) => event.at))) {
          if (time < WINDOW.from || time > WINDOW.to) continue;
          const inQueue = engine
            .queueAt(received, time)
            .filter(({ effectiveCategory }) => effectiveCategory === saturation.category);
          const last = received.saturationAlerts.findLast((alert) => alert.at === time);
          expect(last?.waiting).toBe(inQueue.length);
        }
      }),
    );
  });

  test('las alertas de saturación nunca están a menos de una hora', () => {
    // Con umbral 2 y tres personas hay saturación en muchas de las secuencias.
    const rules = { ...RULES, saturation: { ...RULES.saturation, threshold: 2 } };
    check(
      fc.property(events, (list) => {
        const { saturationAlerts } = engine.project(rules, WINDOW, list);
        saturationAlerts.slice(1).forEach((alert, index) => {
          expect(alert.at - (saturationAlerts[index]?.at ?? 0)).toBeGreaterThanOrEqual(60);
        });
        for (const { waiting } of saturationAlerts) expect(waiting).toBeGreaterThanOrEqual(2);
      }),
    );
  });
});
