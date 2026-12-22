import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Store } from '../../src/application/ports.ts';
import { openStore } from '../../src/persistence/store.ts';
import {
  assignment,
  attempt,
  contents,
  fillTurn,
  logEntry,
  order,
  receipt,
  turn,
} from './records.ts';

let store: Store;

beforeEach(() => {
  store = openStore(':memory:');
});

afterEach(() => {
  store.close();
});

describe('turnos', () => {
  test('se leen iguales a como se guardaron, en orden de creación', () => {
    const second = turn({
      id: 'a',
      source: 'vacio',
      createdAt: '2026-12-22T15:00:00.000Z',
      speed: 'real',
      realTime: { since: '2026-12-22T15:00:00.000Z', clock: 29_940_845 },
      seed: 0.25,
      bedSystemDown: true,
    });
    const first = turn({ id: 'z' });
    store.insertTurn(second);
    store.insertTurn(first);
    expect(store.turns()).toEqual([first, second]);
  });

  test('actualizar reemplaza todos los campos de ese turno y de ningún otro', () => {
    store.insertTurn(turn({ id: 'a' }));
    store.insertTurn(turn({ id: 'b' }));
    const changed = turn({
      id: 'a',
      source: 'vacio',
      createdAt: '2026-12-22T13:00:00.000Z',
      lastUsedAt: '2026-12-22T16:00:00.000Z',
      startsAt: 1,
      clock: 2,
      speed: 'real',
      realTime: { since: '2026-12-22T16:00:00.000Z', clock: 2 },
      scriptPosition: 4,
      seed: 5,
      bedSystemDown: true,
    });
    store.updateTurn(changed);
    expect(store.turns()).toEqual([changed, turn({ id: 'b' })]);
  });

  test('no se puede crear dos veces ni actualizar uno que no existe', () => {
    store.insertTurn(turn());
    expect(() => store.insertTurn(turn({ clock: 0 }))).toThrow();
    expect(() => store.updateTurn(turn({ id: 'otro' }))).toThrow('no está guardado');
    expect(store.turns()).toEqual([turn()]);
  });
});

describe('recepciones', () => {
  test('conservan el evento y el recibo, numeradas por turno desde 1', () => {
    store.insertTurn(turn({ id: 'a' }));
    store.insertTurn(turn({ id: 'b' }));
    const first = store.appendReceipt('a', receipt('EV-2'));
    // El mismo evento otra vez: un duplicado también es una recepción.
    const second = store.appendReceipt('a', receipt('EV-2'));
    const other = store.appendReceipt('b', receipt('EV-1'));

    expect(first).toEqual({ sequence: 1, ...receipt('EV-2') });
    expect(second.sequence).toBe(2);
    expect(other.sequence).toBe(1);
    expect(store.receipts('a')).toEqual([first, second]);
    expect(store.receipts('b')).toEqual([other]);
  });

  test('las órdenes comparten su numeración y se leen aparte', () => {
    store.insertTurn(turn());
    const before = store.appendReceipt('turno-a', receipt('EV-1'));
    const first = store.appendOrder('turno-a', order());
    const after = store.appendReceipt('turno-a', receipt('EV-2'));
    const second = store.appendOrder('turno-a', {
      ...order({ turnClock: 5 }),
      order: { type: 'clarification', patientId: 'PAC-1', eventIds: ['EV-1', 'EV-2'] },
    });
    expect(first).toEqual({ sequence: 2, ...order() });
    expect([after.sequence, second.sequence]).toEqual([3, 4]);
    expect(store.receipts('turno-a')).toEqual([before, after]);
    expect(store.orders('turno-a')).toEqual([first, second]);
  });

  test('vuelven en orden de recepción también con más de una cifra', () => {
    store.insertTurn(turn());
    const ids = Array.from({ length: 12 }, (_, index) => `EV-${index}`);
    for (const id of ids) {
      store.appendReceipt('turno-a', receipt(id));
    }
    expect(store.receipts('turno-a').map((stored) => stored.event.id)).toEqual(ids);
  });

  test('no se guardan para un turno que no existe', () => {
    expect(() => store.appendReceipt('nadie', receipt('EV-1'))).toThrow();
    expect(store.receipts('nadie')).toEqual([]);
  });
});

describe('bitácora', () => {
  beforeEach(() => {
    store.insertTurn(turn({ id: 'a' }));
    store.insertTurn(turn({ id: 'b' }));
  });

  test('numera por turno y sigue la cuenta entre llamadas', () => {
    const full = logEntry({
      type: 'escalamiento',
      from: 'C4',
      to: 'C3',
      detail: 'Espera 241 min; "doble" del objetivo',
      factKey: 'escalation:EV-2',
    });
    const first = store.appendLog('a', [logEntry(), full]);
    const second = store.appendLog('a', [logEntry({ patientId: null, corrects: 2 })]);
    store.appendLog('b', [logEntry()]);

    expect(first).toEqual([
      { sequence: 1, ...logEntry() },
      { sequence: 2, ...full },
    ]);
    expect(second.map((entry) => entry.sequence)).toEqual([3]);
    expect(store.log('a', 0, 10)).toEqual([...first, ...second]);
    expect(store.log('b', 0, 10).map((entry) => entry.sequence)).toEqual([1]);
  });

  test('sin entradas no guarda nada', () => {
    expect(store.appendLog('a', [])).toEqual([]);
    expect(store.log('a', 0, 10)).toEqual([]);
  });

  test('se pagina desde la secuencia siguiente a la indicada', () => {
    store.appendLog(
      'a',
      Array.from({ length: 12 }, () => logEntry()),
    );
    const page = (after: number, limit: number) =>
      store.log('a', after, limit).map((entry) => entry.sequence);
    expect(page(0, 3)).toEqual([1, 2, 3]);
    expect(page(8, 3)).toEqual([9, 10, 11]);
    expect(page(11, 3)).toEqual([12]);
    expect(page(12, 3)).toEqual([]);
  });

  test('también desde la más nueva, con las anteriores a la indicada', () => {
    store.appendLog(
      'a',
      Array.from({ length: 5 }, () => logEntry()),
    );
    store.appendLog('b', [logEntry()]);
    const page = (before: number, limit: number) =>
      store.newestLog('a', before, limit).map((entry) => entry.sequence);
    expect(page(Number.MAX_SAFE_INTEGER, 2)).toEqual([5, 4]);
    expect(page(4, 2)).toEqual([3, 2]);
    expect(page(2, 2)).toEqual([1]);
    expect(page(1, 2)).toEqual([]);
  });

  test('la de una persona trae solo lo suyo y en orden', () => {
    store.appendLog('a', [
      logEntry({ patientId: 'PAC-1' }),
      logEntry({ patientId: 'PAC-2' }),
      logEntry({ patientId: null }),
      logEntry({ patientId: 'PAC-1' }),
    ]);
    store.appendLog('b', [logEntry({ patientId: 'PAC-1' })]);
    expect(store.patientLog('a', 'PAC-1').map((entry) => entry.sequence)).toEqual([1, 4]);
    expect(store.patientLog('a', 'PAC-9')).toEqual([]);
  });

  test('si una entrada falla, no queda ninguna de la misma llamada', () => {
    const wrong = logEntry({ type: 'correccion', corrects: 99 });
    expect(() => store.appendLog('a', [logEntry(), wrong])).toThrow();
    expect(store.log('a', 0, 10)).toEqual([]);
  });

  test('una corrección solo puede apuntar a una entrada anterior del mismo turno', () => {
    store.appendLog('b', [logEntry(), logEntry()]);
    const correction = logEntry({ type: 'correccion', corrects: 2 });
    expect(() => store.appendLog('a', [correction])).toThrow('no existe');
    // Aquí la 2 sería ella misma.
    expect(() => store.appendLog('a', [logEntry(), correction])).toThrow('no existe');
    expect(store.appendLog('a', [logEntry(), logEntry(), correction])).toHaveLength(3);
  });
});

describe('hechos vigentes', () => {
  beforeEach(() => {
    store.insertTurn(turn({ id: 'a' }));
    store.insertTurn(turn({ id: 'b' }));
  });

  test('son los que tienen clave y ninguna corrección, solo de ese turno', () => {
    store.appendLog('a', [
      logEntry({ factKey: 'transition:EV-1' }),
      logEntry({ factKey: null }),
      logEntry({ factKey: 'transition:EV-2' }),
    ]);
    // Corrige la 1 de `b`: la 1 de `a` sigue vigente.
    store.appendLog('b', [
      logEntry({ factKey: 'transition:EV-9' }),
      logEntry({ type: 'correccion', corrects: 1 }),
    ]);
    expect(store.activeFacts('a')).toEqual(
      new Map([
        ['transition:EV-1', 1],
        ['transition:EV-2', 3],
      ]),
    );
    expect(store.activeFacts('b')).toEqual(new Map());
  });

  test('una corrección no cuenta como hecho aunque lleve la misma clave', () => {
    store.appendLog('a', [
      logEntry({ factKey: 'overdue:EV-2' }),
      logEntry({ type: 'correccion', factKey: 'overdue:EV-2', corrects: 1 }),
    ]);
    expect(store.activeFacts('a')).toEqual(new Map());
  });

  test('un hecho corregido que vuelve a valer apunta a su entrada nueva', () => {
    store.appendLog('a', [
      logEntry({ factKey: 'transition:EV-1' }),
      logEntry({ type: 'correccion', corrects: 1 }),
      logEntry({ factKey: 'transition:EV-1' }),
    ]);
    expect(store.activeFacts('a')).toEqual(new Map([['transition:EV-1', 3]]));
  });
});

describe('asignaciones e intentos', () => {
  beforeEach(() => {
    store.insertTurn(turn({ id: 'a' }));
    store.insertTurn(turn({ id: 'b' }));
  });

  test('guardar la misma clave reemplaza el estado, sin tocar otros turnos', () => {
    store.saveAssignment('a', assignment());
    store.saveAssignment('b', assignment());
    const changed = assignment({
      patientId: 'PAC-2',
      arrivalId: 'EV-5',
      state: { status: 'assigned', box: 'BOX-3' },
      rounds: 2,
      requestedAt: 7,
      requestedInstant: '2026-12-22T14:05:00.000Z',
      confirmedInstant: '2026-12-22T14:05:02.000Z',
      lastSentInstant: '2026-12-22T14:05:01.000Z',
    });
    store.saveAssignment('a', changed);
    expect(store.assignments('a')).toEqual([changed]);
    expect(store.assignments('b')).toEqual([assignment()]);
  });

  test('las asignaciones vuelven en el orden en que se pidieron', () => {
    const later = assignment({ key: 'k1', requestedInstant: '2026-12-22T15:00:00.000Z' });
    const earlier = assignment({ key: 'k2' });
    store.saveAssignment('a', later);
    store.saveAssignment('a', earlier);
    expect(store.assignments('a')).toEqual([earlier, later]);
  });

  test('un box sin uso guardado por una versión anterior se lee ya cerrado', () => {
    const old = { status: 'orphaned', box: 'BOX-1', usedBox: 'BOX-2' };
    store.saveAssignment('a', assignment({ state: old as never }));
    expect(store.assignments('a')).toEqual([
      assignment({ state: { status: 'closed', box: 'BOX-1', usedBox: 'BOX-2' } }),
    ]);
  });

  test('reemplazar una asignación conserva sus intentos', () => {
    store.saveAssignment('a', assignment());
    store.saveAttempt('a', attempt());
    store.saveAssignment('a', assignment({ rounds: 2 }));
    expect(store.attempts('a')).toEqual([attempt()]);
  });

  test('un intento en vuelo se completa una vez y después no cambia', () => {
    store.saveAssignment('a', assignment());
    store.saveAttempt('a', attempt());
    const done = attempt({ result: 'tiempo_agotado', elapsedMs: 3_000.75 });
    store.saveAttempt('a', done);
    expect(store.attempts('a')).toEqual([done]);

    store.saveAttempt('a', attempt({ result: 'asignado', elapsedMs: 10 }));
    store.saveAttempt('a', attempt());
    expect(store.attempts('a')).toEqual([done]);
  });

  test('completar un intento conserva la hora en que partió', () => {
    store.saveAssignment('a', assignment());
    store.saveAttempt('a', attempt());
    store.saveAttempt('a', attempt({ startedAt: 'otra', result: 'interrumpido' }));
    expect(store.attempts('a')).toEqual([attempt({ result: 'interrumpido' })]);
  });

  test('los intentos vuelven por clave, ronda y número', () => {
    store.saveAssignment('a', assignment({ key: 'k1' }));
    store.saveAssignment('a', assignment({ key: 'k2' }));
    // Las horas van al revés: si el reloj del equipo retrocede, el orden no cambia.
    const saved = [
      attempt({ key: 'k2', round: 1, attempt: 1, startedAt: '2026-12-22T14:00:01.000Z' }),
      attempt({ key: 'k1', round: 10, attempt: 1, startedAt: '2026-12-22T14:00:02.000Z' }),
      attempt({ key: 'k1', round: 2, attempt: 3, startedAt: '2026-12-22T14:00:03.000Z' }),
      attempt({ key: 'k1', round: 2, attempt: 1, startedAt: '2026-12-22T14:00:04.000Z' }),
    ];
    for (const record of saved) {
      store.saveAttempt('a', record);
    }
    expect(store.attempts('a')).toEqual([saved[3], saved[2], saved[1], saved[0]]);
    expect(store.attempts('b')).toEqual([]);
  });

  test('no hay intentos de una asignación que no se guardó', () => {
    expect(() => store.saveAttempt('a', attempt())).toThrow();
  });
});

describe('transacciones', () => {
  test('devuelven el resultado y guardan todo', () => {
    const result = store.transaction(() => {
      fillTurn(store, 'a');
      return 'listo';
    });
    expect(result).toBe('listo');
    expect(contents(store, 'a').receipts).toHaveLength(1);
  });

  test('si el trabajo lanza, llega ese error y no queda ningún cambio', () => {
    fillTurn(store, 'a');
    const before = contents(store, 'a');
    const failure = new Error('falla a propósito');

    expect(() =>
      store.transaction(() => {
        store.updateTurn(turn({ id: 'a', clock: 99 }));
        store.appendReceipt('a', receipt('EV-2'));
        store.appendLog('a', [logEntry({ factKey: 'transition:EV-2' })]);
        store.saveAssignment('a', assignment({ rounds: 9 }));
        store.saveAttempt('a', attempt({ result: 'asignado', elapsedMs: 1 }));
        fillTurn(store, 'b');
        store.deleteTurn('a');
        throw failure;
      }),
    ).toThrow(failure);

    expect(contents(store, 'a')).toEqual(before);
    expect(store.turns()).toHaveLength(1);
  });

  test('si falla la base a mitad de camino, tampoco queda nada', () => {
    store.insertTurn(turn());
    expect(() =>
      store.transaction(() => {
        store.appendReceipt('turno-a', receipt('EV-1'));
        store.appendReceipt('nadie', receipt('EV-1'));
      }),
    ).toThrow();
    expect(store.receipts('turno-a')).toEqual([]);
  });

  test('tras una falla se sigue guardando, sin saltos en la numeración', () => {
    store.insertTurn(turn());
    expect(() =>
      store.transaction(() => {
        store.appendReceipt('turno-a', receipt('EV-1'));
        throw new Error('falla a propósito');
      }),
    ).toThrow();
    const saved = store.transaction(() => store.appendReceipt('turno-a', receipt('EV-2')));
    expect(saved.sequence).toBe(1);
    expect(store.receipts('turno-a')).toEqual([saved]);
  });

  test('no se anidan, y el intento no deshace la de afuera', () => {
    store.transaction(() => {
      store.insertTurn(turn());
      expect(() => store.transaction(() => store.deleteTurn('turno-a'))).toThrow();
    });
    expect(store.turns()).toEqual([turn()]);
  });
});
