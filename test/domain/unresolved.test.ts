import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import type { ClinicalEvent } from '../../src/domain/types.ts';
import {
  arrival,
  at,
  careStart,
  discharge,
  empty,
  project,
  queue,
  receive,
  triage,
} from './helpers.ts';

const unresolved = (...events: ClinicalEvent[]) => engine.unresolved(project(...events));

const previousVisit = [
  arrival('L1', '07:00'),
  triage('T1', '07:05', 4),
  careStart('I1', '07:30'),
  discharge('A1', '09:00'),
] as const;
const currentVisit = [arrival('L2', '10:00'), triage('T2', '10:05', 2)] as const;

test('sin rechazos no hay nada que aclarar', () => {
  expect(engine.unresolved(empty())).toEqual([]);
  expect(unresolved(...previousVisit, ...currentVisit)).toEqual([]);
});

describe('la visita anterior llega atrasada, evento por evento', () => {
  const [l1, t1, i1, a1] = previousVisit;

  test('la segunda llegada se rechaza, pero la persona sigue en la cola en C2', () => {
    const { projection, invalidated } = receive(...currentVisit, l1);
    expect(invalidated).toEqual(['L2']);
    expect(queue(projection, '10:10')).toEqual(['P C2']);
    expect(engine.unresolved(projection)).toEqual([]);
    expect(engine.episodeOf(projection, 'L2')?.arrivalId).toBe('L1');
  });

  test('con el triage anterior baja a C4 y queda el aviso de uno más urgente', () => {
    const { projection, invalidated } = receive(...currentVisit, l1, t1);
    expect(invalidated).toEqual(['T2']);
    expect(queue(projection, '10:10')).toEqual(['P C4']);
    expect(engine.unresolved(projection)).toEqual([
      {
        patientId: 'P',
        cause: 'more_urgent_triage',
        category: 2,
        since: at('10:05'),
        eventIds: ['T2'],
      },
    ]);
  });

  test('sin el alta figura en atención: sale de la cola y queda por aclarar', () => {
    const { projection } = receive(...currentVisit, l1, t1, i1);
    expect(queue(projection, '10:10')).toEqual([]);
    expect(engine.unresolved(projection)).toEqual([
      {
        patientId: 'P',
        cause: 'missing_close',
        category: 2,
        since: at('10:00'),
        eventIds: ['L2', 'T2'],
      },
    ]);
    expect(engine.episodeOf(projection, 'L2')).toMatchObject({ arrivalId: 'L1', stage: 'in_care' });
  });

  test('el alta la devuelve a la cola en C2', () => {
    const { projection, reconsidered } = receive(...currentVisit, l1, t1, i1, a1);
    expect(reconsidered).toEqual(['L2', 'T2']);
    expect(queue(projection, '10:10')).toEqual(['P C2']);
    expect(engine.unresolved(projection)).toEqual([]);
    expect(engine.episodeOf(projection, 'L2')).toMatchObject({
      arrivalId: 'L2',
      number: 2,
      stage: 'waiting',
    });
  });

  test('cualquier orden de esos eventos termina igual', () => {
    const { projection } = receive(a1, i1, ...currentVisit, t1, l1);
    expect(projection).toEqual(project(...previousVisit, ...currentVisit));
  });
});

describe('falta la llegada', () => {
  test('triage de alguien sin episodio, con la categoría más urgente y la primera hora', () => {
    expect(
      unresolved(triage('A', '09:00', 4), triage('B', '09:10', 2), triage('C', '09:20', 3)),
    ).toEqual([
      {
        patientId: 'P',
        cause: 'missing_arrival',
        category: 2,
        since: at('09:00'),
        eventIds: ['A', 'B', 'C'],
      },
    ]);
  });

  test('triage posterior al cierre de la visita anterior', () => {
    expect(unresolved(...previousVisit, triage('T', '09:01', 3))).toMatchObject([
      { cause: 'missing_arrival', category: 3, eventIds: ['T'] },
    ]);
  });

  test('en el minuto del cierre no se sabe cuál fue primero, así que se muestra', () => {
    expect(unresolved(...previousVisit, triage('T', '09:00', 1))).toMatchObject([
      { cause: 'missing_arrival', category: 1, eventIds: ['T'] },
    ]);
  });

  test('una reevaluación anterior al cierre no deja a nadie por aclarar', () => {
    expect(unresolved(...previousVisit, triage('T', '08:59', 1))).toEqual([]);
  });

  test('un alta o un inicio de atención rechazados no indican que alguien espere', () => {
    expect(unresolved(discharge('A', '09:00'), careStart('I', '09:00', 'Q'))).toEqual([]);
  });

  test('al llegar lo que faltaba sale de la lista', () => {
    const early = triage('T', '09:00', 2);
    expect(engine.unresolved(receive(early).projection)).toHaveLength(1);
    expect(engine.unresolved(receive(early, arrival('L', '08:55')).projection)).toEqual([]);
    // Con una llegada posterior queda esperando un triage nuevo, a la vista.
    expect(engine.unresolved(receive(early, arrival('L', '09:05')).projection)).toEqual([]);
  });
});

describe('falta el cierre', () => {
  const inCare = previousVisit.slice(0, 3);

  test('llegada rechazada de alguien que figura en atención desde antes', () => {
    expect(unresolved(...inCare, arrival('L', '07:31'))).toEqual([
      {
        patientId: 'P',
        cause: 'missing_close',
        category: null,
        since: at('07:31'),
        eventIds: ['L'],
      },
    ]);
  });

  test('una llegada del minuto en que empezó la atención es de esa misma espera', () => {
    expect(unresolved(...inCare, arrival('L', '07:30'))).toEqual([]);
  });

  test('un triage solo, durante la atención, es una reevaluación', () => {
    expect(unresolved(...inCare, triage('T', '08:00', 1))).toEqual([]);
  });

  test('solo cuentan los eventos posteriores al inicio de la atención', () => {
    const list = unresolved(...inCare, triage('ANTES', '07:20', 1), ...currentVisit);
    expect(list).toMatchObject([{ category: 2, eventIds: ['L2', 'T2'] }]);
  });
});

describe('triage más urgente', () => {
  const waiting = [arrival('L', '08:00'), triage('T', '08:05', 3)] as const;

  test('solo si es más urgente que el vigente', () => {
    expect(unresolved(...waiting, triage('X', '08:30', 3))).toEqual([]);
    expect(unresolved(...waiting, triage('X', '08:30', 4))).toEqual([]);
    expect(unresolved(...waiting, triage('X', '08:30', 2), triage('Y', '08:40', 5))).toMatchObject([
      { cause: 'more_urgent_triage', category: 2, since: at('08:30'), eventIds: ['X'] },
    ]);
  });

  test('también si ambos son del minuto en que llegó', () => {
    const list = unresolved(
      arrival('L', '08:00'),
      triage('T1', '08:00', 4),
      triage('T2', '08:00', 1),
    );
    expect(list).toMatchObject([{ cause: 'more_urgent_triage', category: 1, eventIds: ['T2'] }]);
  });

  test('una segunda llegada mientras espera no hace falta aclararla', () => {
    expect(unresolved(...waiting, arrival('L2', '08:30'))).toEqual([]);
  });

  test('un triage anterior a la llegada es una evaluación más antigua que la vigente', () => {
    expect(unresolved(triage('X', '07:59', 1), ...waiting)).toEqual([]);
  });

  test('sale de la lista cuando empieza la atención', () => {
    const list = unresolved(...waiting, triage('X', '08:30', 1), careStart('I', '08:40'));
    expect(list).toEqual([]);
  });
});

describe('fuera de la ventana', () => {
  test('llegada y triage con el año equivocado, de alguien sin episodios', () => {
    expect(
      unresolved(arrival('L', '2025-12-16T09:00'), triage('T', '2025-12-16T09:05', 2)),
    ).toEqual([
      {
        patientId: 'P',
        cause: 'outside_window',
        category: 2,
        since: at('2025-12-16T09:00'),
        eventIds: ['L', 'T'],
      },
    ]);
  });

  test('si además hay un triage dentro de la ventana, lo que falta es la llegada', () => {
    expect(unresolved(arrival('L', '2025-12-16T09:00'), triage('T', '09:05', 2))).toMatchObject([
      { cause: 'missing_arrival', eventIds: ['T'] },
    ]);
  });

  test('no se mezcla con lo que sí está dentro de la ventana', () => {
    const far = [arrival('LEJOS', '2027-12-16T09:00'), triage('T-LEJOS', '2027-12-16T09:05', 1)];
    expect(unresolved(...previousVisit, ...far)).toEqual([]);
    expect(unresolved(...previousVisit.slice(0, 3), ...far)).toEqual([]);
    expect(unresolved(...previousVisit.slice(0, 2), ...far)).toEqual([]);
  });
});

test('primero el triage más urgente, luego lo más antiguo y luego el código', () => {
  const list = unresolved(
    triage('1', '08:00', 5, 'E'),
    arrival('2', '2025-12-16T07:00', 'F'),
    triage('3', '09:00', 2, 'C'),
    triage('4', '09:00', 2, 'B'),
    triage('5', '08:59', 2, 'D'),
    triage('8', '09:00', 2, 'H'),
    triage('6', '10:00', 1, 'A'),
    arrival('7', '2025-12-16T06:00', 'G'),
  );
  expect(list.map(({ patientId }) => patientId)).toEqual(['A', 'D', 'B', 'C', 'H', 'E', 'G', 'F']);
});
