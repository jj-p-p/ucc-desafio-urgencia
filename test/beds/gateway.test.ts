import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createBedGateway } from '../../src/bed-gateway.ts';
import type { RunningSimulator } from '../../src/simulator/types.ts';
import {
  assignments,
  fails,
  keyWith,
  runSimulator,
  SEED,
  send,
  succeeds,
  temporaryDirectory,
  until,
} from '../simulator/support.ts';
import { FakeTimers } from '../support/fake-timers.ts';
import { recordingObserver } from './support.ts';

const TURN = 'turno-1';

/** El conector usa un reloj manual; la latencia del simulador es real, y por eso breve o nula. */
function open(simulator: RunningSimulator) {
  const timers = new FakeTimers();
  const delivered: string[] = [];
  const movements = {
    deliver: (turnId: string) => void delivered.push(turnId),
    forget: (turnId: string) => void delivered.push(`sin ${turnId}`),
  };
  const gateway = createBedGateway({
    simulator,
    movements,
    timers,
    random: () => 0,
    timeScale: 1,
  });
  return {
    timers,
    gateway,
    delivered,
    ...recordingObserver(timers),
    signal: new AbortController().signal,
  };
}

const spaceUrl = (simulator: RunningSimulator, turn = TURN) =>
  `${simulator.url}/espacios/${encodeURIComponent(turn)}`;

test('pide y consulta el box en el espacio del turno', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, observer, signal } = open(simulator);
  const connector = gateway.open('turno 1/a', SEED);
  const request = { patientId: 'PAC-201', key: keyWith(SEED, succeeds) };

  expect(await connector.lookup(request.key, signal)).toEqual({ kind: 'found', box: null });
  expect(await connector.requestBox(request, observer, signal)).toEqual({
    kind: 'assigned',
    box: 'BOX-1',
    attempts: 1,
  });
  expect(await connector.lookup(request.key, signal)).toEqual({ kind: 'found', box: 'BOX-1' });
  expect(await assignments(spaceUrl(simulator, 'turno 1/a'))).toHaveLength(1);
  expect(await assignments(simulator.url)).toEqual([]);
  expect(gateway.timeScale).toBe(1);
});

test('respuesta perdida: el simulador asigna, el conector no se entera y al repetir recibe el mismo box', async () => {
  const simulator = await runSimulator();
  const { gateway, timers, observer, notes, signal } = open(simulator);
  const key = keyWith(
    SEED,
    (draw) => !draw.fails && draw.latencyMs > 5_000,
    (draw) => !draw.fails && draw.latencyMs < 20,
  );
  const outcome = gateway
    .open(TURN, SEED)
    .requestBox({ patientId: 'PAC-201', key }, observer, signal);
  const reserved = () => assignments(spaceUrl(simulator)) as Promise<unknown[]>;
  await until(async () => (await reserved()).length === 1);
  await timers.advance(3_000);
  await timers.advance(250);

  expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-1', attempts: 2 });
  expect(notes[1]).toMatchObject({ outcome: { kind: 'timeout' } });
  expect(await reserved()).toEqual([{ paciente_id: 'PAC-201', clave: key, box: 'BOX-1' }]);
});

test('si el simulador se reinicia a mitad de la solicitud, la clave conserva su box', async () => {
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const key = keyWith(SEED, succeeds, succeeds);
  const request = { patientId: 'PAC-201', key };

  const before = await runSimulator({ database, timeScale: 1_000 });
  const first = open(before);
  void first.gateway.open(TURN, SEED).requestBox(request, first.observer, first.signal);
  await until(async () => ((await assignments(spaceUrl(before))) as unknown[]).length === 1);
  await before.close();
  await until(() => first.notes.length === 2);
  expect(first.notes[1]).toMatchObject({ outcome: { kind: 'network' } });

  const after = await runSimulator({ database, timeScale: 0 });
  const second = open(after);
  const outcome = await second.gateway
    .open(TURN, SEED)
    .requestBox(request, second.observer, second.signal);
  expect(outcome).toMatchObject({ kind: 'assigned', box: 'BOX-1' });
  expect(await assignments(spaceUrl(after))).toHaveLength(1);
  await after.close();
});

test('cada turno tiene su espacio, y abrirlo otra vez devuelve el mismo conector', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, observer, signal } = open(simulator);
  const key = keyWith(SEED, succeeds);
  const one = gateway.open('uno', SEED);
  const two = gateway.open('dos', SEED);
  expect(gateway.open('uno', SEED + 1)).toBe(one);

  await one.requestBox({ patientId: 'PAC-201', key }, observer, signal);
  expect(await two.lookup(key, signal)).toEqual({ kind: 'found', box: null });
});

test('la caída afecta solo a su turno', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, signal } = open(simulator);
  const one = gateway.open('uno', SEED);
  const two = gateway.open('dos', SEED);

  gateway.setDown('uno', true);
  expect([gateway.isDown('uno'), gateway.isDown('dos')]).toEqual([true, false]);
  expect(await one.lookup('x', signal)).toEqual({ kind: 'unavailable' });
  expect(await two.lookup('x', signal)).toEqual({ kind: 'found', box: null });

  gateway.setDown('uno', false);
  expect(await one.lookup('x', signal)).toEqual({ kind: 'found', box: null });
});

test('al abrir un turno y al volver de una caída, el sistema de camas recibe lo que le falta', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, delivered } = open(simulator);
  gateway.open(TURN, SEED);
  gateway.open(TURN, SEED);
  expect(delivered).toEqual([TURN]);
  gateway.setDown(TURN, false);
  expect(delivered).toEqual([TURN, TURN]);
  gateway.close(TURN);
  expect(delivered.at(-1)).toBe(`sin ${TURN}`);
});

test('cancelar una ronda la corta aunque el simulador siga trabajando', async () => {
  const simulator = await runSimulator({ timeScale: 1_000 });
  const { gateway, observer, notes } = open(simulator);
  const abort = new AbortController();
  const outcome = gateway
    .open(TURN, SEED)
    .requestBox({ patientId: 'PAC-201', key: keyWith(SEED, succeeds) }, observer, abort.signal);
  await until(async () => ((await assignments(spaceUrl(simulator))) as unknown[]).length === 1);
  abort.abort();
  expect(await outcome).toEqual({ kind: 'cancelled' });
  expect(notes).toEqual([{ started: 1, at: 0 }]);
});

test('cerrar un turno corta lo que está en curso y elimina su espacio', async () => {
  const simulator = await runSimulator({ timeScale: 1_000 });
  const { gateway, timers, observer, signal } = open(simulator);
  const connector = gateway.open(TURN, SEED);
  const key = keyWith(SEED, succeeds);
  const request = { patientId: 'PAC-201', key };
  const outcome = connector.requestBox(request, observer, signal);
  await until(async () => ((await assignments(spaceUrl(simulator))) as unknown[]).length === 1);

  gateway.close(TURN);
  expect(await outcome).toEqual({ kind: 'cancelled' });
  expect(timers.pending).toBe(0);
  expect((await send('GET', `${spaceUrl(simulator)}/estado`)).status).toBe(404);
  // Quien conserve el conector viejo ya no puede pedir ni consultar nada.
  expect(await connector.requestBox(request, observer, signal)).toEqual({ kind: 'cancelled' });
  expect(await connector.lookup(key, signal)).toEqual({ kind: 'unavailable' });
  gateway.close(TURN);

  const reopened = gateway.open(TURN, SEED);
  expect(reopened).not.toBe(connector);
  expect(await reopened.lookup(key, signal)).toEqual({ kind: 'found', box: null });
});

test('un intento que falla se repite tras la pausa, contra el simulador real', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, timers, observer, notes, signal } = open(simulator);
  const key = keyWith(SEED, fails, succeeds);
  const outcome = gateway
    .open(TURN, SEED)
    .requestBox({ patientId: 'PAC-201', key }, observer, signal);
  await until(() => notes.length === 2);
  await timers.advance(250);
  expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-1', attempts: 2 });
});
