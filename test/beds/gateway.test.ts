import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createBedGateway } from '../../src/bed-gateway.ts';
import { type BedSystemControl, createBedSystemControl } from '../../src/bed-system-control.ts';
import type { Movement } from '../../src/simulator/types.ts';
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

interface Address {
  readonly url: string;
}

const entered = (sequence: number, box = `BOX-${sequence}`): Movement => ({
  kind: 'entered',
  sequence,
  id: `I-${sequence}`,
  patientId: `PAC-${sequence}`,
  box,
  at: sequence,
});

/**
 * El conector usa un reloj manual; la latencia del simulador es real, y por eso breve o nula. Con
 * `diary.push` y `changed` ocurren movimientos en el turno.
 */
function open(simulator: Address, control: Partial<BedSystemControl> = {}) {
  const timers = new FakeTimers();
  const diary: Movement[] = [];
  const logged: string[] = [];
  const causes: unknown[] = [];
  let changed: (turnId: string) => void = () => {};
  const gateway = createBedGateway({
    url: simulator.url,
    control: { ...createBedSystemControl(simulator.url), ...control },
    movements: {
      after: (_, from) => ({
        movements: diary.filter(({ sequence }) => sequence > from),
        readTo: diary.at(-1)?.sequence ?? from,
      }),
      onChange(listener) {
        changed = listener;
      },
    },
    timers,
    random: () => 0,
    timeScale: 1,
    log(message, details) {
      logged.push(message);
      causes.push(details);
    },
  });
  return {
    timers,
    gateway,
    diary,
    logged,
    causes,
    changed: () => changed(TURN),
    ...recordingObserver(timers),
    signal: new AbortController().signal,
  };
}

const spaceUrl = (simulator: Address, turn = TURN) =>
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
  expect(await one.lookup('x', signal)).toEqual({ kind: 'unavailable' });
  expect(await two.lookup('x', signal)).toEqual({ kind: 'found', box: null });

  gateway.setDown('uno', false);
  expect(await one.lookup('x', signal)).toEqual({ kind: 'found', box: null });
});

test('no se puede simular la caída de un turno que no está abierto', async () => {
  const { gateway } = open(await runSimulator());
  expect(() => gateway.setDown(TURN, true)).toThrow('no está abierto');
});

const heard = (simulator: BedSystemControl) =>
  simulator.openSpace(TURN, { seed: SEED, isDown: false });

test('camas recibe lo ocurrido antes de abrir, cada cambio, y al volver lo de la caída', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, diary, changed } = open(simulator);
  diary.push(...Array.from({ length: 120 }, (_, index) => entered(index + 1, 'BOX-1')));
  gateway.open(TURN, SEED);
  await gateway.settle();
  expect(await heard(simulator)).toBe(120);

  diary.push(entered(121));
  changed();
  // Mientras se envía ocurre otro: tampoco se pierde.
  diary.push(entered(122));
  changed();
  await gateway.settle();
  expect(await heard(simulator)).toBe(122);

  gateway.setDown(TURN, true);
  diary.push(entered(123));
  changed();
  await gateway.settle();
  expect((await send('GET', `${spaceUrl(simulator)}/estado`)).status).toBe(503);
  gateway.setDown(TURN, false);
  await gateway.settle();
  expect(await heard(simulator)).toBe(123);
});

test('muchos movimientos se envían por partes, en orden y una sola vez', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const sent: number[][] = [];
  const { gateway, diary, changed } = open(simulator, {
    async hear(id, movements) {
      sent.push(movements.map(({ sequence }) => sequence));
      return simulator.hear(id, movements);
    },
  });
  diary.push(...Array.from({ length: 100 }, (_, index) => entered(index + 1, 'BOX-1')));
  gateway.open(TURN, SEED);
  await gateway.settle();
  expect(sent.map((part) => part.length)).toEqual([50, 50]);
  expect(sent.flat()).toEqual(diary.map(({ sequence }) => sequence));
  changed();
  await gateway.settle();
  expect(sent).toHaveLength(2);
});

test('caído no recibe movimientos: le llegan todos al volver', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const sent: number[] = [];
  const { gateway, diary, changed, logged } = open(simulator, {
    async hear(id, movements) {
      sent.push(...movements.map(({ sequence }) => sequence));
      return simulator.hear(id, movements);
    },
  });
  gateway.open(TURN, SEED);
  gateway.setDown(TURN, true);
  await gateway.settle();
  diary.push(entered(1));
  changed();
  await gateway.settle();
  expect(sent).toEqual([]);
  gateway.setDown(TURN, false);
  await gateway.settle();
  expect(sent).toEqual([1]);
  expect(logged).toEqual([]);
});

test('cada corte se avisa una vez, con su causa; el siguiente se vuelve a avisar', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  let isBroken = false;
  const { gateway, diary, changed, logged, causes } = open(simulator, {
    async hear(id, movements) {
      if (isBroken) throw new Error('sin línea');
      return simulator.hear(id, movements);
    },
  });
  gateway.open(TURN, SEED);
  await gateway.settle();
  for (const cut of [1, 2]) {
    isBroken = true;
    diary.push(entered(cut));
    for (let change = 0; change < 2; change += 1) {
      changed();
      await gateway.settle();
    }
    expect(logged).toHaveLength(cut);
    isBroken = false;
    changed();
    await gateway.settle();
  }
  expect(causes).toEqual([{ error: 'Error: sin línea' }, { error: 'Error: sin línea' }]);
});

test('nadie pide un box antes de que camas sepa quién está en cada uno', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  const { gateway, diary, observer, signal } = open(simulator);
  diary.push(entered(1), entered(2));
  const request = { patientId: 'PAC-9', key: keyWith(SEED, succeeds) };
  const outcome = await gateway.open(TURN, SEED).requestBox(request, observer, signal);
  expect(outcome).toMatchObject({ kind: 'assigned', box: 'BOX-3' });
});

test('con camas apagado avisa una vez; al volver, aunque sin memoria, recibe todo', async () => {
  const first = await runSimulator({ timeScale: 0 });
  const { gateway, diary, logged, changed, observer, notes, signal, timers } = open(first);
  const connector = gateway.open(TURN, SEED);
  await gateway.settle();
  await first.close();
  diary.push(entered(1));
  changed();
  await gateway.settle();
  changed();
  await gateway.settle();
  expect(logged).toEqual(['El sistema de camas no está disponible.']);
  expect(await connector.lookup('x', signal)).toEqual({ kind: 'unavailable' });

  const second = await runSimulator({ timeScale: 0, port: Number(new URL(first.url).port) });
  const request = { patientId: 'PAC-9', key: keyWith(SEED, succeeds) };
  expect(await connector.requestBox(request, observer, signal)).toMatchObject({ box: 'BOX-2' });

  // Pierde el espacio sin que nadie lo note: el primer intento falla y el segundo lo encuentra.
  await second.removeSpace(TURN);
  const again = connector.requestBox(request, observer, signal);
  await until(() => notes.length === 4);
  expect(notes.at(-1)).toMatchObject({ outcome: { kind: 'network' } });
  await timers.advance(250);
  expect(await again).toMatchObject({ kind: 'assigned', box: 'BOX-2', attempts: 2 });
});

test('si camas no responde al eliminar un turno, lo elimina antes de volver a crearlo', async () => {
  const simulator = await runSimulator({ timeScale: 0 });
  let isBroken = true;
  const removed: string[] = [];
  const { gateway, diary } = open(simulator, {
    async removeSpace(id) {
      if (isBroken) throw new Error('sin línea');
      removed.push(id);
      await simulator.removeSpace(id);
    },
  });
  diary.push(entered(5));
  gateway.open(TURN, SEED);
  gateway.close(TURN);
  await gateway.settle();
  expect(removed).toEqual([]);
  isBroken = false;
  diary.length = 0;
  gateway.open(TURN, SEED);
  await gateway.settle();
  expect(removed).toEqual([TURN]);
  expect(await heard(simulator)).toBe(0);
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
  await gateway.settle();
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
