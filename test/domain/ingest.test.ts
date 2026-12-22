import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { ClinicalEvent, Fact, Rules } from '../../src/domain/types.ts';
import {
  arrival,
  at,
  careStart,
  discharge,
  empty,
  hospitalization,
  project,
  queue,
  receive,
  triage,
  WINDOW,
} from './helpers.ts';

const factKeys = (facts: readonly Fact[]) => facts.map(({ key }) => key);

describe('eventos repetidos', () => {
  const start = project(arrival('L', '08:00'), triage('T', '08:05', 3));

  test('repetir un evento no cambia nada', () => {
    const result = engine.ingest(start, arrival('L', '08:00'));
    expect(result).toEqual({
      projection: start,
      outcome: 'duplicate',
      reason: null,
      conflict: false,
      late: true,
      reconsidered: [],
      invalidated: [],
    });
    expect(result.projection).toBe(start);
  });

  test.each<[string, ClinicalEvent]>([
    ['otra hora', triage('T', '23:00', 3)],
    ['otra persona', triage('T', '08:05', 3, 'Q')],
    ['otra categoría', triage('T', '08:05', 1)],
    ['otro tipo', arrival('T', '08:05')],
  ])('con %s se conserva el primero y se avisa', (_, event) => {
    const result = engine.ingest(start, event);
    expect(result).toMatchObject({ outcome: 'duplicate', conflict: true, late: false });
    expect(result.projection).toBe(start);
  });

  test('un alta repetida como hospitalización es un conflicto', () => {
    const { projection } = receive(discharge('A', '08:30'));
    expect(engine.ingest(projection, hospitalization('A', '08:30')).conflict).toBe(true);
  });

  test('un inicio con otro box es un conflicto; con el mismo, no', () => {
    const inCare = engine.ingest(start, careStart('I', '08:30', 'P', 'BOX-1')).projection;
    expect(engine.ingest(inCare, careStart('I', '08:30', 'P', 'BOX-2')).conflict).toBe(true);
    expect(engine.ingest(inCare, careStart('I', '08:30', 'P', 'BOX-1')).conflict).toBe(false);
  });

  test('project también conserva el primero', () => {
    const projection = project(
      arrival('L', '08:00'),
      triage('T', '08:05', 2),
      triage('T', '08:05', 5),
    );
    expect(projection.events).toHaveLength(2);
    expect(queue(projection, '08:05')).toEqual(['P C2']);
  });

  test('reenviar un rechazado repite su rechazo, hasta que se acepta', () => {
    const early = triage('T', '08:05', 3);
    const rejected = receive(early).projection;
    expect(engine.ingest(rejected, early)).toMatchObject({
      outcome: 'duplicate',
      reason: 'no_arrival',
    });
    const accepted = engine.ingest(rejected, arrival('L', '08:00')).projection;
    expect(engine.ingest(accepted, early)).toMatchObject({ outcome: 'duplicate', reason: null });
  });
});

describe('ventana del turno', () => {
  // El turno empieza el 16 a las 06:00: acepta desde el 15 hasta el 17 a esa hora.
  test.each([
    ['2026-12-15T06:00', 'accepted'],
    ['2026-12-15T05:59', 'rejected'],
    ['2026-12-17T06:00', 'accepted'],
    ['2026-12-17T06:01', 'rejected'],
  ])('%s: %s', (time, outcome) => {
    const { projection, ...result } = receive(arrival('L', time));
    expect(result).toMatchObject({
      outcome,
      conflict: false,
      reason: outcome === 'rejected' ? 'outside_window' : null,
    });
    expect(projection.events).toHaveLength(1);
    expect(projection.episodes.size).toBe(outcome === 'accepted' ? 1 : 0);
  });

  test('quien ya esperaba antes del inicio conserva su espera', () => {
    const projection = project(
      arrival('L', '2026-12-16T05:30'),
      triage('T', '2026-12-16T05:40', 3),
    );
    expect(engine.queueAt(projection, at('06:30'))).toMatchObject([{ waited: 50 }]);
  });
});

describe('eventos atrasados', () => {
  test('es atrasado solo si su hora es anterior a la del último evento', () => {
    const { projection } = receive(arrival('L', '08:00'), triage('T', '08:05', 3));
    expect(engine.ingest(empty(), arrival('L', '08:00')).late).toBe(false);
    expect(engine.ingest(projection, arrival('X', '08:04', 'Q')).late).toBe(true);
    expect(engine.ingest(projection, arrival('X', '08:05', 'Q')).late).toBe(false);
    expect(engine.ingest(projection, arrival('X', '08:06', 'Q')).late).toBe(false);
    const atTheEnd = receive(arrival('FIN', '2026-12-17T06:00')).projection;
    expect(engine.ingest(atTheEnd, arrival('X', '2026-12-17T05:59', 'Q')).late).toBe(true);
  });

  test('una hora imposible no hace pasar por atrasado lo que llega después', () => {
    const { projection } = receive(
      arrival('L', '08:00'),
      arrival('LEJOS', '2027-12-16T08:00', 'Q'),
    );
    const result = engine.ingest(projection, triage('T', '08:05', 3));
    expect(result).toMatchObject({ outcome: 'accepted', late: false });
    expect(queue(result.projection, '08:05')).toEqual(['P C3']);
  });

  test('la llegada que faltaba acepta el triage rechazado, y lo informa', () => {
    const result = receive(triage('T', '08:05', 3), arrival('L', '08:00'));
    expect(result).toMatchObject({
      outcome: 'accepted',
      late: true,
      reconsidered: ['T'],
      invalidated: [],
    });
    expect(queue(result.projection, '08:05')).toEqual(['P C3']);
  });

  test('en el mismo minuto también, y no cuenta como atrasada', () => {
    const result = receive(triage('T', '08:00', 3), arrival('L', '08:00'));
    expect(result).toMatchObject({ outcome: 'accepted', late: false, reconsidered: ['T'] });
  });

  test('un triage anterior reemplaza al vigente, y lo informa', () => {
    const result = receive(
      arrival('L', '08:00'),
      triage('T2', '08:10', 2),
      triage('T1', '08:05', 5),
    );
    expect(result).toMatchObject({
      outcome: 'accepted',
      reason: null,
      late: true,
      reconsidered: [],
      invalidated: ['T2'],
    });
    expect(queue(result.projection, '08:10')).toEqual(['P C5']);
  });

  test('un rechazo nuevo no aparece entre los invalidados', () => {
    const result = receive(triage('T0', '08:00', 3), careStart('I', '08:10'));
    expect(result).toMatchObject({ outcome: 'rejected', reason: 'no_arrival', invalidated: [] });
  });

  test('recibir algo posterior no rehace lo anterior', () => {
    // Rehacerlo en cada evento detendría el servicio al final de un turno largo.
    let reviewed = 0;
    const rules: Rules = {
      ...RULES,
      get escalatingCategories() {
        reviewed += 1;
        return RULES.escalatingCategories;
      },
    };
    const people = Array.from({ length: 100 }, (_, index) => `P${index}`);
    const attended = engine.project(
      rules,
      WINDOW,
      people.flatMap((patientId) => [
        arrival(`L-${patientId}`, '08:00', patientId),
        triage(`T-${patientId}`, '08:00', 3, patientId),
        careStart(`I-${patientId}`, '08:01', patientId),
      ]),
    );
    reviewed = 0;
    const { projection } = engine.ingest(attended, arrival('X', '08:02', 'X'));
    expect(projection.episodes.size).toBe(people.length + 1);
    expect(reviewed).toBe(0);
  });

  test('ingest no modifica la proyección que recibe', () => {
    const before = project(arrival('L', '08:00'), careStart('I', '08:10'));
    const copy = structuredClone(before);
    engine.ingest(before, triage('T', '08:05', 3));
    engine.ingest(before, triage('T', '09:00', 3));
    expect(before).toEqual(copy);
  });
});

describe('episodeOf', () => {
  const visit = [
    arrival('L1', '08:00'),
    triage('T1', '08:05', 3),
    careStart('I1', '08:20'),
    discharge('A1', '09:00'),
  ];

  test('una llegada aceptada da el episodio que abrió', () => {
    const projection = project(...visit, arrival('L2', '10:00'));
    expect(engine.episodeOf(projection, 'L1')).toMatchObject({ number: 1, arrivalId: 'L1' });
    expect(engine.episodeOf(projection, 'L2')).toMatchObject({ number: 2, arrivalId: 'L2' });
  });

  test('distingue dos episodios abiertos en el mismo minuto', () => {
    const projection = project(
      arrival('L1', '08:00'),
      triage('T1', '08:00', 3),
      careStart('I1', '08:00'),
      discharge('A1', '08:00'),
      arrival('L2', '08:00'),
    );
    expect(engine.episodeOf(projection, 'L1')?.arrivalId).toBe('L1');
    expect(engine.episodeOf(projection, 'L2')?.arrivalId).toBe('L2');
  });

  test('una llegada rechazada da el episodio abierto a esa hora, no el último', () => {
    const projection = project(...visit, arrival('EXTRA', '08:30'), arrival('L2', '10:00'));
    expect(projection.rejections.has('EXTRA')).toBe(true);
    expect(engine.episodeOf(projection, 'EXTRA')?.arrivalId).toBe('L1');
  });

  test('una llegada anterior de la misma espera no deja huérfana a la primera', () => {
    const { projection } = receive(
      arrival('L', '10:00'),
      triage('T', '10:05', 2),
      arrival('ANTES', '09:50'),
    );
    expect(engine.episodeOf(projection, 'L')).toMatchObject({
      arrivalId: 'ANTES',
      triage: { eventId: 'T' },
    });
  });

  test('es null si no existe, no es una llegada o está fuera de la ventana', () => {
    const projection = project(...visit, arrival('LEJOS', '2026-12-18T10:00'));
    expect(engine.episodeOf(projection, 'NADA')).toBeNull();
    expect(engine.episodeOf(projection, 'T1')).toBeNull();
    expect(engine.episodeOf(projection, 'LEJOS')).toBeNull();
  });
});

describe('hechos', () => {
  test('una visita completa, por hora y luego por clave', () => {
    const projection = project(
      arrival('L', '08:00'),
      triage('T', '08:00', 1),
      careStart('I', '08:05'),
      discharge('A', '08:10'),
    );
    const base = { type: 'transition', patientId: 'P' };
    expect(engine.factsAt(projection, at('08:10'))).toEqual([
      { ...base, key: 'transition:L', at: at('08:00'), eventId: 'L', from: null, to: 'arrived' },
      {
        ...base,
        key: 'transition:T',
        at: at('08:00'),
        eventId: 'T',
        from: 'arrived',
        to: 'waiting',
      },
      expect.objectContaining({ key: 'overdue:T', at: at('08:01') }),
      {
        ...base,
        key: 'transition:I',
        at: at('08:05'),
        eventId: 'I',
        from: 'waiting',
        to: 'in_care',
      },
      {
        ...base,
        key: 'transition:A',
        at: at('08:10'),
        eventId: 'A',
        from: 'in_care',
        to: 'discharged',
      },
    ]);
  });

  test('a la misma hora decide la clave, y una hospitalización también cierra', () => {
    const projection = project(
      arrival('L', '08:00'),
      triage('T', '08:00', 1),
      arrival('X', '08:01', 'Q'),
      careStart('I', '08:05'),
      hospitalization('H', '08:10'),
    );
    const facts = engine.factsAt(projection, at('08:10'));
    expect(factKeys(facts).slice(2, 4)).toEqual(['overdue:T', 'transition:X']);
    expect(facts.at(-1)).toMatchObject({
      key: 'transition:H',
      from: 'in_care',
      to: 'hospitalized',
    });
  });

  test('incluye lo ocurrido en ese minuto y nada posterior', () => {
    const projection = project(
      arrival('L', '08:00'),
      triage('T', '08:05', 1),
      careStart('I', '08:10'),
    );
    expect(factKeys(engine.factsAt(projection, at('07:59')))).toEqual([]);
    expect(factKeys(engine.factsAt(projection, at('08:00')))).toEqual(['transition:L']);
    expect(factKeys(engine.factsAt(projection, at('08:05')))).toEqual([
      'transition:L',
      'transition:T',
    ]);
  });

  test('un rechazo aparece de inmediato, aunque su hora no haya llegado', () => {
    const projection = project(discharge('A', '23:00'), arrival('L', '2030-01-01T00:00'));
    expect(engine.factsAt(projection, at('08:00'))).toEqual([
      {
        type: 'rejection',
        key: 'rejection:A:no_arrival',
        at: at('23:00'),
        patientId: 'P',
        eventId: 'A',
        reason: 'no_arrival',
      },
      expect.objectContaining({ key: 'rejection:L:outside_window' }),
    ]);
  });

  test('la saturación lleva su hora y su conteo', () => {
    const crowd = ['A', 'B', 'C', 'D', 'E'].flatMap((patientId) => [
      arrival(`L-${patientId}`, '08:00', patientId),
      triage(`T-${patientId}`, '08:10', 3, patientId),
    ]);
    const saturation = (time: string) =>
      engine.factsAt(project(...crowd), at(time)).filter(({ type }) => type === 'saturation');
    expect(saturation('08:09')).toEqual([]);
    expect(saturation('08:10')).toEqual([
      { type: 'saturation', key: `saturation:${at('08:10')}`, at: at('08:10'), waiting: 5 },
    ]);
  });

  test('dos cruces a la misma hora por triages distintos tienen claves distintas', () => {
    const first = receive(arrival('L', '07:50'), triage('T3', '10:00', 3)).projection;
    const second = engine.ingest(first, triage('T4', '08:00', 4)).projection;
    const escalations = (projection: typeof first) =>
      engine
        .factsAt(projection, at('12:01'))
        .filter(({ type }) => type === 'escalation')
        .map((fact) => [fact.key, fact.at]);
    expect(escalations(first)).toEqual([['escalation:T3', at('12:01')]]);
    expect(escalations(second)).toEqual([['escalation:T4', at('12:01')]]);
  });
});
