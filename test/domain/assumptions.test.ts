import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import { acceptanceExamples, officialEvents } from '../support/fixtures.ts';
import { at, clock, officialDay, WINDOW } from './helpers.ts';
import { replay, toMinute, until, type Variant } from './reference.ts';

/** Repite las cifras de docs/supuestos.md que salen de los datos. */

const events = officialEvents();
const day = officialDay();
const projection = engine.project(RULES, WINDOW, day);
const { criterios_1_y_2: morning, dia_completo: fullDay } = acceptanceExamples();

const queueWith = (time: string, variant: Variant = {}) =>
  replay(until(events, time), variant).queueAt(toMinute(time));

const morningQueue = (variant: Variant) => {
  const people = morning.cola_esperada.map(({ paciente_id }) => paciente_id);
  return queueWith(morning.corte, variant).filter((row) => people.includes(row.paciente_id));
};

const officialAlerts = fullDay.alertas_saturacion_a_lo_largo_del_dia.map((time) => time.slice(11));

describe('el cálculo aparte sirve de comparación', () => {
  test('reproduce los resultados oficiales', () => {
    expect(morningQueue({})).toEqual(morning.cola_esperada);
    expect(queueWith(fullDay.corte).map(({ motivo: _, ...row }) => row)).toEqual(
      fullDay.cola_esperada,
    );
    expect(replay(events).alerts).toEqual(officialAlerts);
  });

  test('coincide con el motor en cada minuto de la jornada', () => {
    for (let minute = at('06:00'); minute <= at('19:00'); minute += 1) {
      const expected = queueWith(`2026-12-16T${clock(minute)}`);
      const actual = engine.queueAt(projection, minute).map((entry) => ({
        paciente_id: entry.patientId,
        categoria_efectiva: entry.effectiveCategory,
        escalada: entry.escalation !== null,
        motivo: entry.escalationReason,
      }));
      expect(actual, clock(minute)).toEqual(expected);
    }
  });
});

describe('lecturas descartadas', () => {
  test('esperar desde la llegada da 250 minutos y una alerta menos', () => {
    const variant: Variant = { waitSince: 'arrival' };
    const reason = morningQueue(variant).find(({ paciente_id }) => paciente_id === 'PAC-104');
    expect(reason?.motivo).toBe('escalada de C4 a C3: espera 250 min > 2 x 120 min');
    const { alerts } = replay(events, variant);
    expect(officialAlerts.filter((time) => !alerts.includes(time))).toEqual(['08:18']);
    expect(alerts).toHaveLength(10);
  });

  test('ordenar por la hora de escalar invierte a PAC-104 y PAC-101', () => {
    expect(morningQueue({ orderByEscalation: true }).map((row) => row.paciente_id)).toEqual([
      'PAC-103',
      'PAC-101',
      'PAC-104',
      'PAC-102',
    ]);
  });

  test('si C2 escalara, PAC-225 no estaría en C2 a las 12:00', () => {
    const rules = { ...RULES, escalatingCategories: [2, 3, 4, 5] as const };
    const queue = engine.queueAt(engine.project(rules, WINDOW, day), at(fullDay.corte));
    const entry = queue.find(({ patientId }) => patientId === 'PAC-225');
    expect(entry?.effectiveCategory).toBe(1);
  });

  test('contar por categoría de triage alerta a las 10:00 y no a las 10:06', () => {
    const { alerts } = replay(events, { saturationBy: 'triage_category' });
    expect(alerts.slice(0, 4)).toEqual(['07:14', '08:18', '10:00', '11:08']);
  });

  test('una alerta por hora de reloj adelanta la segunda a las 08:08', () => {
    expect(replay(events, { oncePer: 'clock_hour' }).alerts.slice(0, 2)).toEqual([
      '07:14',
      '08:08',
    ]);
  });

  test('evaluar cada minuto adelanta la segunda a las 08:14', () => {
    expect(replay(events, { evaluate: 'every_minute' }).alerts.slice(0, 2)).toEqual([
      '07:14',
      '08:14',
    ]);
  });

  test('escalar con el doble exacto también pasa los ejemplos: no los contradice', () => {
    const variant: Variant = { exactDouble: true };
    expect(morningQueue(variant)).toEqual(morning.cola_esperada);
    expect(queueWith(fullDay.corte, variant).map(({ motivo: _, ...row }) => row)).toEqual(
      fullDay.cola_esperada,
    );
    expect(replay(events, variant).alerts).toEqual(officialAlerts);
  });
});

describe('cifras de los datos', () => {
  test('de 56 inicios, 52 no son de la primera persona y 41 usan un box sin salida registrada', () => {
    const { starts } = replay(events);
    expect(starts).toHaveLength(56);
    expect(starts.filter(({ patientId, first }) => patientId !== first)).toHaveLength(52);
    expect(starts.filter(({ boxInUse }) => boxInUse)).toHaveLength(41);
  });

  test('al final quedan 46 personas en la cola y 18 en atención', () => {
    const last = Math.max(...day.map((event) => event.at));
    expect(clock(last)).toBe('18:37');
    expect(engine.queueAt(projection, last)).toHaveLength(46);
    const current = [...projection.episodes.values()].map((episodes) => episodes.at(-1));
    expect(current.filter((episode) => episode?.stage === 'in_care')).toHaveLength(18);
  });

  test('los 9 repetidos son idénticos al original y ninguna línea retrocede en la hora', () => {
    const originals = new Map<string, string>();
    const repeated = events.filter((event) => {
      const text = JSON.stringify(event);
      const original = originals.get(event.event_id);
      if (original !== undefined) expect(text).toBe(original);
      originals.set(event.event_id, original ?? text);
      return original !== undefined;
    });
    expect(repeated).toHaveLength(9);
    const times = events.map(({ fecha_hora }) => fecha_hora);
    expect(times).toEqual([...times].sort());
  });

  test('nadie vuelve a ingresar después de su cierre', () => {
    expect([...projection.episodes.values()].every((episodes) => episodes.length === 1)).toBe(true);
  });

  test('hay empates de triage durante el día, pero no en los cortes oficiales', () => {
    const tiesAt = (minute: number) => {
      const keys = engine
        .queueAt(projection, minute)
        .map((entry) => `${entry.effectiveCategory} ${entry.triagedAt}`);
      return keys.length - new Set(keys).size;
    };
    expect(tiesAt(at(morning.corte))).toBe(0);
    expect(tiesAt(at(fullDay.corte))).toBe(0);
    expect(tiesAt(at('18:37'))).toBeGreaterThan(0);
  });

  test('PAC-104 cumple la condición a las 11:01, con 241 minutos', () => {
    const fact = engine
      .factsAt(projection, at('11:05'))
      .find(
        ({ type, ...rest }) =>
          type === 'escalation' && 'patientId' in rest && rest.patientId === 'PAC-104',
      );
    expect(fact).toMatchObject({
      at: at('11:01'),
      reason: 'escalada de C4 a C3: espera 241 min > 2 x 120 min',
    });
  });
});
