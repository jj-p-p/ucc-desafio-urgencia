import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { Category, Episode } from '../../src/domain/types.ts';
import { arrival, at, careStart, discharge, empty, project, queue, triage } from './helpers.ts';

const waiting = (category: Category) =>
  project(arrival('L', '07:50'), triage('T', '08:00', category));

const entryAfter = (category: Category, minutes: number) =>
  engine.queueAt(waiting(category), at('08:00') + minutes)[0];

describe('tiempo excedido', () => {
  test.each([
    [1, 0, 0],
    [1, 1, 1],
    [2, 10, 0],
    [2, 11, 1],
    [3, 60, 0],
    [3, 61, 1],
    [4, 121, 1],
    [5, 241, 1],
  ] as const)('C%i a los %i minutos: %i de exceso', (category, minutes, overdue) => {
    const projection = waiting(category);
    expect(entryAfter(category, minutes)).toMatchObject({
      waited: minutes,
      target: RULES.targets[category],
      overdue,
    });
    const facts = engine
      .factsAt(projection, at('08:00') + minutes)
      .filter(({ type }) => type === 'overdue');
    expect(facts).toEqual(
      overdue === 0
        ? []
        : [
            {
              type: 'overdue',
              key: 'overdue:T',
              at: at('08:00') + RULES.targets[category] + 1,
              patientId: 'P',
              category,
              target: RULES.targets[category],
            },
          ],
    );
  });

  test('es un solo hecho por triage, aunque la espera siga', () => {
    const facts = engine.factsAt(waiting(2), at('23:00'));
    expect(facts.filter(({ type }) => type === 'overdue')).toHaveLength(1);
  });
});

describe('escalamiento', () => {
  test.each([
    [3, 120],
    [4, 240],
    [5, 480],
  ] as const)('C%i no escala a los %i minutos y sí al siguiente', (category, double) => {
    expect(entryAfter(category, double)).toMatchObject({
      triageCategory: category,
      effectiveCategory: category,
      escalation: null,
      escalationReason: null,
    });
    expect(entryAfter(category, double + 1)).toMatchObject({
      triageCategory: category,
      effectiveCategory: category - 1,
      target: RULES.targets[category],
      escalation: {
        from: category,
        to: category - 1,
        crossedAt: at('08:00') + double + 1,
      },
      escalationReason: `escalada de C${category} a C${category - 1}: espera ${double + 1} min > 2 x ${double / 2} min`,
    });
  });

  test.each([1, 2] as const)('C%i no escala ni con 24 horas de espera', (category) => {
    expect(entryAfter(category, 1_440)).toMatchObject({
      effectiveCategory: category,
      escalation: null,
    });
  });

  test('sube una sola categoría, aunque pase el día completo', () => {
    expect(entryAfter(5, 1_440)?.effectiveCategory).toBe(4);
    const facts = engine.factsAt(waiting(5), at('08:00') + 1_440);
    expect(facts.filter(({ type }) => type === 'escalation')).toHaveLength(1);
  });

  test('el hecho conserva la hora del cruce y no la de la consulta', () => {
    const escalation = (time: string) =>
      engine.factsAt(waiting(3), at(time)).find(({ type }) => type === 'escalation');
    expect(escalation('10:00')).toBeUndefined();
    expect(escalation('10:01')).toEqual({
      type: 'escalation',
      key: 'escalation:T',
      at: at('10:01'),
      patientId: 'P',
      from: 3,
      to: 2,
      reason: 'escalada de C3 a C2: espera 121 min > 2 x 60 min',
    });
    expect(escalation('15:00')).toEqual(escalation('10:01'));
  });

  test('la espera deja de correr cuando empieza la atención', () => {
    const episodeSeenAt = (start: string): Episode => {
      const projection = project(
        arrival('L', '07:50'),
        triage('T', '08:00', 3),
        careStart('I', start),
      );
      const episode = engine.currentEpisode(projection, 'P');
      if (!episode) throw new Error('Falta el episodio');
      return episode;
    };
    expect(engine.escalationOf(RULES, episodeSeenAt('10:00'), at('15:00'))).toBeNull();
    expect(engine.escalationOf(RULES, episodeSeenAt('10:01'), at('15:00'))).toEqual({
      from: 3,
      to: 2,
      crossedAt: at('10:01'),
    });
    expect(engine.escalationOf(RULES, episodeSeenAt('12:00'), at('10:00'))).toBeNull();
  });

  test('sin triage no hay escalamiento', () => {
    const episode = engine.currentEpisode(project(arrival('L', '07:50')), 'P');
    expect(episode && engine.escalationOf(RULES, episode, at('23:00'))).toBeNull();
  });
});

describe('quién está y en qué orden', () => {
  test('una cola vacía es una lista vacía', () => {
    expect(engine.queueAt(empty(), at('08:00'))).toEqual([]);
  });

  test('una fila lleva todos sus datos', () => {
    const projection = project(
      arrival('L', '07:50'),
      triage('T', '08:00', 4),
      arrival('L2', '07:55', 'Q'),
      triage('T2', '08:10', 2, 'Q'),
    );
    expect(engine.queueAt(projection, at('10:05'))).toEqual([
      {
        patientId: 'Q',
        position: 1,
        triageCategory: 2,
        effectiveCategory: 2,
        triagedAt: at('08:10'),
        waited: 115,
        target: 10,
        overdue: 105,
        escalation: null,
        escalationReason: null,
      },
      {
        patientId: 'P',
        position: 2,
        triageCategory: 4,
        effectiveCategory: 4,
        triagedAt: at('08:00'),
        waited: 125,
        target: 120,
        overdue: 5,
        escalation: null,
        escalationReason: null,
      },
    ]);
  });

  test('se entra con el triage y se sale con el inicio de la atención, en su minuto', () => {
    const projection = project(
      arrival('L', '08:00'),
      triage('T', '08:10', 3),
      careStart('I', '08:20'),
      discharge('A', '08:30'),
      arrival('L2', '09:00'),
      triage('T2', '09:10', 2),
    );
    expect(queue(projection, '07:00')).toEqual([]);
    expect(queue(projection, '08:09')).toEqual([]);
    expect(queue(projection, '08:10')).toEqual(['P C3']);
    expect(queue(projection, '08:19')).toEqual(['P C3']);
    expect(queue(projection, '08:20')).toEqual([]);
    expect(queue(projection, '09:09')).toEqual([]);
    expect(queue(projection, '09:10')).toEqual(['P C2']);
  });

  test('quien escala se ordena por su hora de triage entre los de su nueva categoría', () => {
    const projection = project(
      arrival('L1', '07:00', 'ESCALADA'),
      triage('T1', '07:00', 4, 'ESCALADA'),
      arrival('L2', '09:30', 'RECIENTE'),
      triage('T2', '09:30', 3, 'RECIENTE'),
      arrival('L3', '06:50', 'ANTIGUA'),
      triage('T3', '06:59', 5, 'ANTIGUA'),
    );
    expect(queue(projection, '11:00')).toEqual(['RECIENTE C3', 'ESCALADA C4', 'ANTIGUA C5']);
    expect(queue(projection, '11:01')).toEqual(['ESCALADA C3', 'RECIENTE C3', 'ANTIGUA C5']);
  });

  test('un empate de triage lo decide la llegada y luego el código', () => {
    // Los identificadores van al revés que los códigos: no son ellos los que deciden.
    const projection = project(
      ...(['C', 'B', 'A', 'D'] as const).flatMap((patientId, index) => [
        arrival(`L${index}`, patientId === 'C' ? '07:59' : '08:00', patientId),
        triage(`T${index}`, '08:10', 3, patientId),
      ]),
    );
    expect(queue(projection, '08:10')).toEqual(['C C3', 'A C3', 'B C3', 'D C3']);
  });

  test('en un empate, la llegada que cuenta es la de esta visita y no una anterior', () => {
    const projection = project(
      arrival('L1', '06:00', 'VUELVE'),
      triage('T1', '06:05', 3, 'VUELVE'),
      careStart('I1', '06:10', 'VUELVE'),
      discharge('A1', '06:30', 'VUELVE'),
      arrival('L2', '08:00', 'NUEVA'),
      arrival('L3', '08:05', 'VUELVE'),
      triage('T2', '08:10', 3, 'NUEVA'),
      triage('T3', '08:10', 3, 'VUELVE'),
    );
    expect(queue(projection, '08:10')).toEqual(['NUEVA C3', 'VUELVE C3']);
  });

  test('quien recibe triage en el minuto en que llega ya está en la cola', () => {
    expect(queue(project(arrival('L', '08:00'), triage('T', '08:00', 2)), '08:00')).toEqual([
      'P C2',
    ]);
  });
});
