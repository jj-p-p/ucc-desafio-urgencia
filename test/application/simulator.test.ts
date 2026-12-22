import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { createApplication } from '../../src/application/application.ts';
import type { Store } from '../../src/application/ports.ts';
import { createBedGateway } from '../../src/bed-gateway.ts';
import { createBedSystemControl } from '../../src/bed-system-control.ts';
import { readPatientMovements } from '../../src/patient-movements.ts';
import { openStore } from '../../src/persistence/store.ts';
import { startSimulator } from '../../src/simulator/server.ts';
import { assignments, until } from '../simulator/support.ts';
import { FakeTimers } from '../support/fake-timers.ts';
import {
  assignmentOf,
  careStart,
  keyFor,
  memoryStore,
  shortcuts,
  time,
  waiting,
} from './support.ts';

/** Servicio con el conector y el simulador reales; solo el reloj del servicio es manual. */
async function realService(store: Store, database: string, now = 0) {
  const timers = new FakeTimers();
  const simulator = await startSimulator({
    seed: 1,
    timeScale: 0,
    database,
    host: '127.0.0.1',
    port: 0,
  });
  const movements = readPatientMovements(store);
  const beds = createBedGateway({
    url: simulator.url,
    control: createBedSystemControl(simulator.url),
    movements,
    timers,
    random: () => 0,
    timeScale: 1,
    log: () => {},
  });
  const app = createApplication({
    store: movements.store,
    timers,
    wallClock: () => new Date(Date.UTC(2026, 11, 22, 14) + now + timers.now()),
    bootId: `arranque-${now}`,
    newTurnId: () => 'turno',
    newSeed: () => 7,
    newEventId: () => 'orden',
    officialEvents: [],
    beds,
    log: () => {},
  });
  const close = async () => {
    await app.close();
    await beds.settle();
    await simulator.close();
  };
  return { app, timers, simulator, close };
}

/** Hace pasar el tiempo del servicio mientras la red responde en tiempo real. */
async function advanceUntil(timers: FakeTimers, condition: () => boolean): Promise<void> {
  await until(async () => {
    if (condition()) return true;
    await timers.advance(50);
    return false;
  });
}

test('pide box al simulador, se recupera de una caída y no duplica al reiniciar', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'urgencia-aplicacion-'));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  const diary = join(directory, 'urgencia.sqlite');
  const database = join(directory, 'camas.sqlite');

  const firstStore = openStore(diary);
  const first = await realService(firstStore, database);
  const { turno_id } = first.app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno;
  const { send, board } = shortcuts(first, turno_id);
  send(...waiting('P', '07:00', 2), ...waiting('Q', '07:00', 3));
  first.app.requestBox(turno_id, 'P');
  await advanceUntil(first.timers, () => assignmentOf(board(), 'P')?.estado === 'asignado');
  first.app.controlSimulator(turno_id, { caido: true });
  first.app.requestBox(turno_id, 'Q');
  await advanceUntil(first.timers, () => assignmentOf(board(), 'Q')?.estado === 'pendiente_de_box');
  const box = assignmentOf(board(), 'P')?.box;
  await first.close();
  firstStore.close();

  const secondStore = openStore(diary);
  const second = await realService(secondStore, database, 60_000);
  const after = shortcuts(second, turno_id);
  expect(after.board().simulador.caido).toBe(true);
  expect(assignmentOf(after.board(), 'P')?.box).toBe(box);
  second.app.controlSimulator(turno_id, { caido: false });
  await advanceUntil(second.timers, () => assignmentOf(after.board(), 'Q')?.estado === 'asignado');

  const space = `${second.simulator.url}/espacios/${turno_id}`;
  const reserved = (await assignments(space)) as Array<{ clave: string }>;
  expect(reserved.map(({ clave }) => clave).sort()).toEqual([keyFor('P'), keyFor('Q')]);
  await second.close();
  secondStore.close();
});

test('si la atención empieza con la solicitud en vuelo, encuentra en el simulador el box sin uso', async () => {
  const { app, timers, simulator, close } = await realService(memoryStore(), ':memory:');
  const { turno_id } = app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno;
  const { send, unused } = shortcuts({ app }, turno_id);
  const space = `${simulator.url}/espacios/${turno_id}`;
  const reserved = async () => (await assignments(space)) as unknown[];

  // Con esta semilla la clave del primer intento puede fallar: se pide hasta que quede una reserva.
  send(...waiting('P', '07:00', 2));
  app.requestBox(turno_id, 'P');
  await until(async () => {
    if ((await reserved()).length === 1) return true;
    await timers.advance(250);
    return false;
  });
  send(careStart('I', '07:01', 'P', 'BOX-OTRO'));
  await advanceUntil(timers, () => unused() === 1);
  expect(app.patient(turno_id, 'P').asignaciones).toMatchObject([
    { estado: 'cerrada', box: 'BOX-1' },
  ]);
  await close();
});
