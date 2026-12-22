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

  test('un inicio de atención rechazado saca de la lista solo lo anterior', () => {
    const attended = [triage('T1', '09:00', 2), careStart('I', '09:10')];
    expect(unresolved(...attended)).toEqual([]);
    expect(unresolved(triage('T1', '09:10', 2), careStart('I', '09:10'))).toEqual([]);
    expect(unresolved(...attended, triage('T2', '09:11', 3))).toMatchObject([
      { category: 3, eventIds: ['T2'] },
    ]);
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
  const inCare = [previousVisit[0], previousVisit[1], previousVisit[2]] as const;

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

  test('una llegada sola del minuto en que empezó la atención es de esa misma espera', () => {
    expect(unresolved(...inCare, arrival('L', '07:30'))).toEqual([]);
  });

  test('esa misma llegada, con su triage, es otra visita', () => {
    expect(unresolved(...inCare, arrival('L', '07:30'), triage('T', '07:35', 1))).toMatchObject([
      { cause: 'missing_close', category: 1, eventIds: ['L', 'T'] },
    ]);
  });

  test('una llegada repetida mientras esperaba no convierte una reevaluación en otra visita', () => {
    expect(unresolved(...inCare, arrival('L', '07:10'), triage('T', '08:00', 1))).toEqual([]);
  });

  test('una llegada posterior cuenta aunque otra sea del minuto del inicio', () => {
    expect(unresolved(...inCare, arrival('L', '07:30'), arrival('M', '07:31'))).toMatchObject([
      { cause: 'missing_close', eventIds: ['L', 'M'] },
    ]);
  });

  test('una reevaluación anterior a la nueva llegada no cuenta para la nueva visita', () => {
    expect(
      unresolved(...inCare, triage('REEVALUADO', '08:00', 1), arrival('L', '10:00')),
    ).toMatchObject([{ category: null, since: at('10:00'), eventIds: ['L'] }]);
  });

  test('sale de la lista cuando llega el inicio de la segunda atención, aunque se rechace', () => {
    const { projection } = receive(...inCare, ...currentVisit, careStart('I2', '10:20'));
    expect(engine.unresolved(projection)).toEqual([]);
  });

  test('un inicio con hora anterior a su triage no esconde a quien se clasificó después', () => {
    const inCare = previousVisit.slice(0, 3);
    for (const time of ['10:00', '10:04']) {
      expect(unresolved(...inCare, ...currentVisit, careStart('I2', time))).toMatchObject([
        { patientId: 'P', cause: 'missing_close', category: 2, eventIds: ['L2', 'T2'] },
      ]);
    }
    // Sin un triage posterior, o desde el minuto del suyo, sí es la atención de esa visita.
    const [l2] = currentVisit;
    expect(unresolved(...inCare, l2, careStart('I2', '10:04'))).toEqual([]);
    expect(unresolved(...inCare, ...currentVisit, careStart('I2', '10:05'))).toEqual([]);
    const again = triage('T3', '10:30', 1);
    expect(unresolved(...inCare, ...currentVisit, careStart('I2', '10:20'), again)).toEqual([]);
  });

  test('un triage solo, durante la atención, es una reevaluación', () => {
    expect(unresolved(...inCare, triage('T', '08:00', 1))).toEqual([]);
  });

  test('solo cuentan los eventos posteriores al inicio de la atención', () => {
    const list = unresolved(...inCare, triage('ANTES', '07:20', 1), ...currentVisit);
    expect(list).toMatchObject([{ category: 2, eventIds: ['L2', 'T2'] }]);
  });
});

describe('el cierre de la visita anterior se registra después de la nueva llegada', () => {
  const inCare = [previousVisit[0], previousVisit[1], previousVisit[2]] as const;
  const lateDischarge = discharge('A1', '10:06');

  test('no esconde a quien ya tenía llegada y triage', () => {
    expect(unresolved(...inCare, ...currentVisit, lateDischarge)).toEqual([
      {
        patientId: 'P',
        cause: 'missing_arrival',
        category: 2,
        since: at('10:00'),
        eventIds: ['L2', 'T2'],
      },
    ]);
  });

  test('una llegada sola no basta, pero su triage la vuelve a mostrar', () => {
    const [l2] = currentVisit;
    expect(unresolved(...inCare, l2, lateDischarge)).toEqual([]);
    expect(unresolved(...inCare, l2, lateDischarge, triage('T2', '10:10', 1))).toMatchObject([
      { cause: 'missing_arrival', category: 1, eventIds: ['L2', 'T2'] },
    ]);
  });

  test('si la segunda visita ya tuvo su atención, no queda nada por aclarar', () => {
    expect(
      unresolved(...inCare, ...currentVisit, careStart('I2', '10:20'), discharge('A2', '11:00')),
    ).toEqual([]);
  });

  test('una nueva llegada la devuelve a la vista, a la espera de triage', () => {
    const { projection } = receive(
      ...inCare,
      ...currentVisit,
      lateDischarge,
      arrival('L3', '10:07'),
    );
    expect(engine.unresolved(projection)).toEqual([]);
    expect(engine.currentEpisode(projection, 'P')).toMatchObject({
      arrivalId: 'L3',
      stage: 'arrived',
    });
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

  test('de alguien con una visita cerrada, solo si es posterior al cierre', () => {
    const next = [arrival('L-2027', '2027-12-16T09:00'), triage('T-2027', '2027-12-16T09:05', 1)];
    const old = [arrival('L-2025', '2025-12-16T09:00'), triage('T-2025', '2025-12-16T09:05', 1)];
    expect(unresolved(...previousVisit, ...next, ...old)).toMatchObject([
      { cause: 'outside_window', category: 1, eventIds: ['L-2027', 'T-2027'] },
    ]);
    expect(unresolved(...previousVisit, ...old)).toEqual([]);
  });

  test('un inicio de atención con hora imposible no esconde a nadie', () => {
    expect(unresolved(triage('T', '09:00', 1), careStart('I', '2027-12-16T09:00'))).toMatchObject([
      { cause: 'missing_arrival', eventIds: ['T'] },
    ]);
  });

  test('no se mezcla con lo que sí está dentro de la ventana', () => {
    const far = [arrival('LEJOS', '2027-12-16T09:00'), triage('T-LEJOS', '2027-12-16T09:05', 1)];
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
