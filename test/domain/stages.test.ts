import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import type { ClinicalEvent } from '../../src/domain/types.ts';
import {
  arrival,
  at,
  careStart,
  discharge,
  empty,
  hospitalization,
  project,
  receive,
  triage,
} from './helpers.ts';

const situations: Record<string, ClinicalEvent[]> = {
  'sin episodio': [],
  'esperando triage': [arrival('L', '08:00')],
  'en cola': [arrival('L', '08:00'), triage('T', '08:05', 3)],
  'en atención': [arrival('L', '08:00'), triage('T', '08:05', 3), careStart('I', '08:20')],
  alta: [
    arrival('L', '08:00'),
    triage('T', '08:05', 3),
    careStart('I', '08:20'),
    discharge('A', '08:40'),
  ],
  hospitalización: [
    arrival('L', '08:00'),
    triage('T', '08:05', 3),
    careStart('I', '08:20'),
    hospitalization('H', '08:40'),
  ],
};

const attempts = {
  llegada: arrival('X', '09:00'),
  triage: triage('X', '09:00', 2),
  inicio_atencion: careStart('X', '09:00', 'P', 'BOX-7'),
  alta: discharge('X', '09:00'),
  hospitalizacion: hospitalization('X', '09:00'),
};

/** Etapa que queda si se acepta, o código de rechazo. En el orden de `attempts`. */
const expected: Record<keyof typeof situations, string[]> = {
  'sin episodio': ['arrived', 'no_arrival', 'no_arrival', 'no_arrival', 'no_arrival'],
  'esperando triage': ['stage_already_recorded', 'waiting', 'no_triage', 'no_triage', 'no_triage'],
  'en cola': [
    'stage_already_recorded',
    'stage_already_recorded',
    'in_care',
    'no_care_start',
    'no_care_start',
  ],
  'en atención': [
    'stage_already_recorded',
    'stage_already_recorded',
    'stage_already_recorded',
    'discharged',
    'hospitalized',
  ],
  alta: ['arrived', 'episode_closed', 'episode_closed', 'episode_closed', 'episode_closed'],
  hospitalización: [
    'arrived',
    'episode_closed',
    'episode_closed',
    'episode_closed',
    'episode_closed',
  ],
};

describe('cada tipo de evento en cada situación', () => {
  for (const [situation, events] of Object.entries(situations)) {
    Object.entries(attempts).forEach(([kind, event], index) => {
      test(`${situation} + ${kind}`, () => {
        const before = project(...events);
        const result = engine.ingest(before, event);
        const outcome = expected[situation]?.[index];
        const stage = engine.currentEpisode(result.projection, 'P')?.stage;
        if (result.outcome === 'accepted') {
          expect(stage).toBe(outcome);
          expect(result.reason).toBeNull();
        } else {
          expect(result.outcome).toBe('rejected');
          expect(result.reason).toBe(outcome);
          expect(result.projection.rejections.get('X')).toBe(outcome);
          expect(result.projection.episodes).toEqual(before.episodes);
        }
      });
    });
  }
});

test('el episodio guarda la hora y el contenido de cada etapa', () => {
  const { projection } = receive(
    arrival('L', '08:00'),
    triage('T', '08:05', 4),
    careStart('I', '08:20', 'P', 'BOX-3'),
    hospitalization('H', '08:40'),
  );
  expect(engine.currentEpisode(projection, 'P')).toEqual({
    patientId: 'P',
    arrivalId: 'L',
    number: 1,
    stage: 'hospitalized',
    arrivedAt: at('08:00'),
    triage: { eventId: 'T', at: at('08:05'), category: 4 },
    careStart: { at: at('08:20'), box: 'BOX-3' },
    closedAt: at('08:40'),
  });
});

test('volver después del cierre abre otro episodio y conserva el anterior', () => {
  const projection = project(...(situations.alta ?? []), arrival('L2', '10:00'));
  expect(projection.episodes.get('P')).toMatchObject([
    { number: 1, arrivalId: 'L', stage: 'discharged' },
    { number: 2, arrivalId: 'L2', stage: 'arrived', triage: null, careStart: null, closedAt: null },
  ]);
  expect(engine.currentEpisode(projection, 'P')?.arrivalId).toBe('L2');
});

test('nadie tiene episodio antes de su primera llegada', () => {
  expect(engine.currentEpisode(empty(), 'P')).toBeNull();
});

describe('eventos en el mismo minuto', () => {
  test('se aplican en su orden natural, no en el de sus identificadores', () => {
    const { projection } = receive(
      hospitalization('1', '09:00'),
      careStart('2', '09:00'),
      triage('3', '09:00', 3),
      arrival('4', '09:00'),
    );
    expect(projection.rejections.size).toBe(0);
    expect(projection.events.map(({ id }) => id)).toEqual(['4', '3', '2', '1']);
    expect(engine.currentEpisode(projection, 'P')?.stage).toBe('hospitalized');
  });

  test('un alta y una nueva llegada valen ambas', () => {
    const { projection } = receive(
      arrival('L1', '08:00'),
      triage('T1', '08:05', 4),
      careStart('I1', '08:30'),
      discharge('A1', '09:00'),
      arrival('L2', '09:00'),
      triage('T2', '09:05', 2),
    );
    expect(projection.rejections.size).toBe(0);
    expect(engine.queueAt(projection, at('09:05'))).toMatchObject([
      { patientId: 'P', triageCategory: 2, triagedAt: at('09:05') },
    ]);
  });

  test('una visita completa puede empezar en el minuto en que termina la anterior', () => {
    const projection = project(
      ...(situations['en atención'] ?? []),
      discharge('A', '09:00'),
      arrival('L2', '09:00'),
      triage('T2', '09:00', 1),
      careStart('I2', '09:00'),
      discharge('A2', '09:00'),
      arrival('L3', '09:00'),
    );
    expect(projection.rejections.size).toBe(0);
    expect(projection.episodes.get('P')?.map(({ stage }) => stage)).toEqual([
      'discharged',
      'discharged',
      'arrived',
    ]);
  });

  test('entre dos eventos iguales gana el de identificador menor', () => {
    for (const ids of [
      ['T-1', 'T-2'],
      ['T-2', 'T-1'],
    ] as const) {
      const { projection } = receive(
        arrival('L', '08:00'),
        ...ids.map((id) => triage(id, '08:05', id === 'T-1' ? 4 : 2)),
      );
      expect(engine.currentEpisode(projection, 'P')?.triage?.eventId).toBe('T-1');
    }
  });
});
