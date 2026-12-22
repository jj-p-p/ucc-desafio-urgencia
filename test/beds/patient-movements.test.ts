import { expect, onTestFinished, test } from 'vitest';
import { readPatientMovements } from '../../src/patient-movements.ts';
import { openSimulatorStore } from '../../src/simulator/store.ts';
import type { Movement } from '../../src/simulator/types.ts';
import {
  careStart,
  emptyTurn,
  memoryStore,
  time,
  triage,
  waiting,
} from '../application/support.ts';

/** Turno en pausa a las 09:00, con la memoria que arma el sistema de camas con cada cambio. */
function sharedTurn() {
  const ward = openSimulatorStore(':memory:');
  onTestFinished(() => ward.close());
  const received: Movement[] = [];
  const movements = readPatientMovements(memoryStore());
  movements.onChange((turnId) => {
    const pending = movements.after(turnId, ward.lastHeard(turnId) ?? 0).movements;
    received.push(...pending);
    ward.hear(turnId, pending);
  });
  const { store } = movements;
  const turn = emptyTurn({ store });
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  ward.createSpace(turn.turnId, 1);
  turn.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
  turn.advanceTo('09:00');
  const inside = () => ward.occupants(turn.turnId).map(({ patientId, box }) => [patientId, box]);
  return { ...turn, received, inside, after: (from: number) => movements.after(turn.turnId, from) };
}

test('ingresar a un box y salir son movimientos; llegar, esperar o pedir box, no', async () => {
  const turn = sharedTurn();
  turn.app.requestBox(turn.turnId, 'P');
  await turn.timers.advance(0);
  expect(turn.received).toEqual([]);

  turn.send(careStart('IP', '08:00', 'P', 'Pasillo'));
  turn.passTo('BOX-2', {}, 'Q');
  expect(turn.inside()).toEqual([
    ['P', 'Pasillo'],
    ['Q', 'BOX-2'],
  ]);
  turn.leave('hospitalizacion', {}, 'P');
  turn.leave('alta', {}, 'Q');
  expect(turn.inside()).toEqual([]);
  expect(turn.received.map(({ kind }) => kind)).toEqual(['entered', 'entered', 'left', 'left']);
  expect(turn.received[0]).toMatchObject({ id: 'IP', patientId: 'P', box: 'Pasillo' });
});

test('anular o corregir un paso también se informa', () => {
  const turn = sharedTurn();
  const { response } = turn.passTo('BOX-2');
  const corrected = turn.passTo('BOX-5', { corrige: response.evento_anulable }).response;
  expect(turn.inside()).toEqual([['P', 'BOX-5']]);
  turn.undo(corrected.evento_anulable);
  expect(turn.inside()).toEqual([]);
});

test('un evento atrasado cambia quién está dónde', () => {
  const turn = sharedTurn();
  // El paso de R se rechaza hasta que llega su triage; el de P queda sin efecto con uno anterior.
  turn.send(waiting('R', '07:00')[0] ?? never(), careStart('IR', '08:30', 'R', 'BOX-3'));
  expect(turn.inside()).toEqual([]);
  turn.send(triage('TR', '07:30', 3, 'R'));
  expect(turn.inside()).toEqual([['R', 'BOX-3']]);
  turn.send(careStart('IP', '08:30', 'P', 'BOX-1'), careStart('IP2', '08:00', 'P', 'BOX-4'));
  expect(turn.inside().toSorted()).toEqual([
    ['P', 'BOX-4'],
    ['R', 'BOX-3'],
  ]);
});

test('lo que un código repetido traiga de distinto no cuenta', () => {
  const turn = sharedTurn();
  turn.send(careStart('IP', '08:00', 'P', 'BOX-1'), careStart('IP', '08:00', 'P', 'BOX-6'));
  expect(turn.inside()).toEqual([['P', 'BOX-1']]);
});

test('siempre se puede seguir desde el último recibido', () => {
  const turn = sharedTurn();
  turn.passTo('BOX-1', {}, 'P');
  turn.passTo('BOX-2', {}, 'Q');
  const [first, second] = turn.received;
  expect(turn.after(0).movements).toEqual([first, second]);
  expect(turn.after(first?.sequence ?? 0).movements).toEqual([second]);
  const { readTo } = turn.after(0);
  expect(turn.after(readTo)).toEqual({ movements: [], readTo });
});

test('un cambio que no se pudo guardar no se informa', () => {
  const turn = sharedTurn();
  expect(() => turn.passTo('BOX-1', { hora: time('06:30') })).toThrow();
  expect(turn.received).toEqual([]);
});

function never(): never {
  throw new Error('Falta un evento.');
}
