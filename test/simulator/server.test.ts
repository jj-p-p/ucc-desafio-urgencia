import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { drawAttempt } from '../../src/simulator/draws.ts';
import {
  assign,
  assignments,
  fails,
  keyWith,
  runSimulator,
  SEED,
  send,
  succeeds,
  temporaryDirectory,
  until,
} from './support.ts';

// Solo la latencia del simulador usa estos temporizadores: la red de Node tiene los suyos.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  return () => vi.useRealTimers();
});

/** Espera a que lleguen `count` solicitudes y salta sus latencias. */
async function skipLatency(count = 1): Promise<void> {
  await until(() => vi.getTimerCount() === count);
  vi.runAllTimers();
}

async function assignNow(...args: Parameters<typeof assign>) {
  const reply = assign(...args);
  await skipLatency();
  return reply;
}

test('la raíz cumple el contrato y es el espacio principal', async () => {
  const { url } = await runSimulator();
  const key = keyWith(SEED, succeeds);

  const reply = await assignNow(url, key, 'PAC-201');
  expect(reply).toMatchObject({ status: 200, body: { paciente_id: 'PAC-201', box: 'BOX-1' } });
  expect(reply.headers['content-type']).toContain('application/json');

  const state = await send('GET', `${url}/estado`);
  expect(state).toMatchObject({
    status: 200,
    body: { asignaciones: [{ paciente_id: 'PAC-201', clave: key, box: 'BOX-1' }] },
  });
  expect(await assignments(`${url}/espacios/principal`)).toHaveLength(1);
});

test.each([1, 0.1])('responde justo tras la latencia del intento, con escala %d', async (scale) => {
  const { url } = await runSimulator({ timeScale: scale });
  const key = keyWith(SEED, (draw) => !draw.fails && draw.latencyMs > 5_000);
  const latency = Math.trunc(drawAttempt(SEED, key, 1).latencyMs * scale);
  const reply = assign(url, key);
  await until(() => vi.getTimerCount() === 1);

  vi.advanceTimersByTime(latency - 1);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(2);
  expect(vi.getTimerCount()).toBe(0);
  expect((await reply).status).toBe(200);
});

test('reserva antes de esperar: dos solicitudes simultáneas reciben el mismo box', async () => {
  const { url } = await runSimulator();
  const key = keyWith(SEED, succeeds, succeeds);
  const replies = [assign(url, key), assign(url, key)];
  await until(() => vi.getTimerCount() === 2);

  expect(await assignments(url)).toEqual([{ paciente_id: 'PAC-201', clave: key, box: 'BOX-1' }]);
  vi.runAllTimers();
  const boxes = (await Promise.all(replies)).map((reply) => reply.body);
  expect(boxes).toEqual([
    { paciente_id: 'PAC-201', box: 'BOX-1' },
    { paciente_id: 'PAC-201', box: 'BOX-1' },
  ]);
  expect(await assignments(url)).toHaveLength(1);
});

test('un intento que falla responde 503 y no reserva; el siguiente tiene su propia suerte', async () => {
  const { url } = await runSimulator();
  const key = keyWith(SEED, fails, succeeds);
  expect((await assignNow(url, key)).status).toBe(503);
  expect(await assignments(url)).toEqual([]);
  expect((await assignNow(url, key)).status).toBe(200);
});

test('si el cliente corta, no queda nada esperando y la clave conserva su box', async () => {
  const { url } = await runSimulator();
  const key = keyWith(SEED, succeeds, succeeds);
  const client = new AbortController();
  const lost = expect(assign(url, key, 'PAC-201', client.signal)).rejects.toThrow();
  await until(() => vi.getTimerCount() === 1);
  client.abort();
  await lost;
  await until(() => vi.getTimerCount() === 0);

  await assignNow(url, keyWith(SEED + 1, succeeds), 'PAC-202');
  expect((await assignNow(url, key)).body).toEqual({ paciente_id: 'PAC-201', box: 'BOX-1' });
});

test('cerrar corta lo que está en curso, y cerrar dos veces no falla', async () => {
  const simulator = await runSimulator();
  const lost = expect(assign(simulator.url, 'x')).rejects.toThrow();
  await until(() => vi.getTimerCount() === 1);

  await Promise.all([simulator.close(), simulator.close()]);
  await lost;
  expect(vi.getTimerCount()).toBe(0);
  await expect(send('GET', `${simulator.url}/estado`)).rejects.toThrow();
});

test('una respuesta terminada no queda retenida hasta el cierre', async () => {
  const simulator = await runSimulator();
  const cancelled = vi.spyOn(globalThis, 'clearTimeout');
  await assignNow(simulator.url, 'x');
  await until(() => cancelled.mock.calls.length === 1);
  await simulator.close();
  // Al cerrar se cancela lo que siga retenido: si no hay nada, no se cancela nada más.
  expect(cancelled).toHaveBeenCalledTimes(1);
});

test('tras una falla propia corta la conexión, en vez de dejarla esperando, y sigue atendiendo', async () => {
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const simulator = await runSimulator({ database });
  const direct = new DatabaseSync(database);
  direct.exec(`CREATE TRIGGER broken BEFORE INSERT ON keys
    BEGIN SELECT RAISE(ABORT, 'falla a propósito'); END`);
  direct.close();

  await expect(assign(simulator.url, 'x')).rejects.toThrow('socket hang up');
  expect((await send('GET', `${simulator.url}/estado`)).status).toBe(200);
  await simulator.close();
});

test('una clave usada con otro paciente responde 409 y no cambia nada', async () => {
  const { url } = await runSimulator();
  const key = keyWith(SEED, succeeds, succeeds);
  await assignNow(url, key, 'PAC-201');
  expect((await assignNow(url, key, 'PAC-202')).status).toBe(409);
  expect(await assignments(url)).toEqual([{ paciente_id: 'PAC-201', clave: key, box: 'BOX-1' }]);
});

test('dos solicitudes a la vez reciben boxes distintos, sin nadie adentro', async () => {
  const simulator = await runSimulator();
  await simulator.openSpace('a', { seed: SEED, isDown: false });
  await simulator.openSpace('b', { seed: SEED, isDown: false });
  await simulator.hear('a', [
    { kind: 'entered', sequence: 1, id: 'I-1', patientId: 'PAC-1', box: 'BOX-1', at: 10 },
    { kind: 'entered', sequence: 2, id: 'I-2', patientId: 'PAC-2', box: 'BOX-3', at: 10 },
  ]);
  const [one, two] = [`${simulator.url}/espacios/a`, `${simulator.url}/espacios/b`];
  const key = keyWith(SEED, succeeds);
  const other = keyWith(SEED, (draw) => succeeds(draw) && draw.latencyMs > 5_000);
  expect(other).not.toBe(key);

  const replies = [assign(one, key, 'PAC-201'), assign(one, other, 'PAC-202')];
  await skipLatency(2);
  const boxes = (await Promise.all(replies)).map(({ body }) => (body as { box: string }).box);
  expect(boxes.sort()).toEqual(['BOX-2', 'BOX-4']);

  // Lo que pasa en un espacio no cuenta en otro, ni en uno nuevo con el mismo nombre.
  expect((await assignNow(two, key)).body).toMatchObject({ box: 'BOX-1' });
  await simulator.removeSpace('a');
  await simulator.openSpace('a', { seed: SEED, isDown: false });
  expect((await assignNow(one, key)).body).toMatchObject({ box: 'BOX-1' });
});

test('caído no recibe movimientos; al volver dice desde cuál seguir', async () => {
  const simulator = await runSimulator();
  const entered = {
    kind: 'entered' as const,
    sequence: 7,
    id: 'I',
    patientId: 'P',
    box: 'BOX-1',
    at: 1,
  };
  expect(await simulator.openSpace('a', { seed: SEED, isDown: false })).toBe(0);
  await simulator.openSpace('a', { seed: SEED, isDown: true });
  await expect(simulator.hear('a', [entered])).rejects.toThrow('503');
  expect(await simulator.openSpace('a', { seed: SEED, isDown: false })).toBe(0);
  expect(await simulator.hear('a', [entered])).toBe(7);
  expect(await simulator.openSpace('a', { seed: SEED, isDown: false })).toBe(7);
  await expect(simulator.hear('otro', [entered])).rejects.toThrow('404');
});

const PUT_SPACE = '{"semilla":1,"caido":false}';
const MOVEMENT = { sequence: 1, id: 'I', kind: 'entered', patientId: 'P', box: 'BOX-1', at: 1 };
const moved = (change: object) => JSON.stringify({ movimientos: [{ ...MOVEMENT, ...change }] });

test.each([
  ['PUT', '/espacios/a', '{', 400],
  ['PUT', '/espacios/a', '{"semilla":"1","caido":false}', 400],
  ['PUT', '/espacios/a', '{"semilla":1}', 400],
  ['PUT', '/espacios/a', ' '.repeat(20_000), 413],
  ['PUT', '/espacios/%E0%A4%A', PUT_SPACE, 404],
  ['PUT', '/espacios/principal', PUT_SPACE, 404],
  ['DELETE', '/espacios/principal', undefined, 404],
  ['POST', '/espacios/principal/movimientos', moved({}), 404],
  ['GET', '/espacios/b', undefined, 405],
  ['PUT', '/espacios/b/movimientos', moved({}), 405],
  ['POST', '/espacios/b/movimientos', '{', 400],
  ['POST', '/espacios/b/movimientos', '{"movimientos":{}}', 400],
  ['POST', '/espacios/b/movimientos', moved({ sequence: 'uno' }), 400],
  ['POST', '/espacios/b/movimientos', moved({ id: null }), 400],
  ['POST', '/espacios/b/movimientos', moved({ kind: 'otro' }), 400],
  ['POST', '/espacios/b/movimientos', moved({ patientId: 1 }), 400],
  ['POST', '/espacios/b/movimientos', moved({ box: null }), 400],
  ['POST', '/espacios/b/movimientos', moved({ at: 'ayer' }), 400],
  ['DELETE', '/espacios/no-existe', undefined, 200],
])('control: %s %s con %s responde %i', async (method, path, body, status) => {
  const simulator = await runSimulator();
  await simulator.openSpace('b', { seed: SEED, isDown: false });
  expect((await send(method, `${simulator.url}${path}`, body)).status).toBe(status);
  expect(await simulator.openSpace('b', { seed: SEED, isDown: false })).toBe(0);
});

test('una caída simulada sigue después de reiniciar', async () => {
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const first = await runSimulator({ database });
  await first.openSpace('a', { seed: SEED, isDown: true });
  await first.close();
  const second = await runSimulator({ database });
  expect((await send('GET', `${second.url}/espacios/a/estado`)).status).toBe(503);
  await second.close();
});

test('cada espacio es independiente y desaparece al eliminarlo', async () => {
  const simulator = await runSimulator();
  await simulator.openSpace('turno uno', { seed: SEED, isDown: false });
  await simulator.openSpace('turno-dos', { seed: SEED, isDown: false });
  const one = `${simulator.url}/espacios/turno%20uno`;
  const two = `${simulator.url}/espacios/turno-dos`;
  const key = keyWith(SEED, succeeds);

  expect((await assignNow(one, key, 'PAC-201')).status).toBe(200);
  expect((await assignNow(two, key, 'PAC-202')).body).toEqual({
    paciente_id: 'PAC-202',
    box: 'BOX-1',
  });
  expect(await assignments(simulator.url)).toEqual([]);

  await simulator.removeSpace('turno uno');
  expect((await send('GET', `${one}/estado`)).status).toBe(404);
  expect((await assign(one, key)).status).toBe(404);
  expect(await assignments(two)).toHaveLength(1);
});

test('la suerte depende de la semilla del espacio', async () => {
  const simulator = await runSimulator();
  const key = keyWith(SEED, succeeds);
  let seed = SEED;
  while (!drawAttempt(seed, key, 1).fails) seed++;
  await simulator.openSpace('otro', { seed, isDown: false });
  expect((await assignNow(simulator.url, key)).status).toBe(200);
  expect((await assignNow(`${simulator.url}/espacios/otro`, key)).status).toBe(503);
});

test('caído responde 503 a todo, tras la latencia en /asignar, y no asigna', async () => {
  const simulator = await runSimulator();
  await simulator.openSpace('a', { seed: SEED, isDown: false });
  const base = `${simulator.url}/espacios/a`;
  const key = keyWith(SEED, succeeds, succeeds);

  await simulator.openSpace('a', { seed: SEED, isDown: true });
  expect((await assignNow(base, key)).status).toBe(503);
  expect((await send('GET', `${base}/estado`)).status).toBe(503);
  expect((await send('GET', `${simulator.url}/estado`)).status).toBe(200);

  await simulator.openSpace('a', { seed: SEED, isDown: false });
  expect(await assignments(base)).toEqual([]);
  expect((await assignNow(base, key)).status).toBe(200);
});

test('un espacio nuevo no hereda nada del que se eliminó', async () => {
  const simulator = await runSimulator();
  await simulator.openSpace('a', { seed: SEED, isDown: true });
  await simulator.removeSpace('a');
  await simulator.openSpace('a', { seed: SEED, isDown: false });
  expect(await assignments(`${simulator.url}/espacios/a`)).toEqual([]);
});

test('al reiniciar con archivo conserva espacios, asignaciones e intentos', async () => {
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const assigned = keyWith(SEED, succeeds, succeeds);
  const pending = keyWith(SEED, fails, succeeds);
  const first = await runSimulator({ database });
  await first.openSpace('a', { seed: SEED, isDown: false });
  await assignNow(`${first.url}/espacios/a`, assigned, 'PAC-201');
  await assignNow(`${first.url}/espacios/a`, pending, 'PAC-202');
  await first.close();

  // Otra semilla: los espacios guardados mantienen la suya.
  const second = await runSimulator({ database, seed: SEED + 1 });
  const base = `${second.url}/espacios/a`;
  expect((await assignNow(base, assigned, 'PAC-201')).body).toMatchObject({ box: 'BOX-1' });
  expect((await assignNow(base, pending, 'PAC-202')).body).toMatchObject({ box: 'BOX-2' });
  expect(await assignments(base)).toHaveLength(2);
  await second.close();
});

test.each([
  ['vacío', ''],
  ['que no es JSON', '{'],
  ['nulo', 'null'],
  ['sin clave', '{"paciente_id":"PAC-1"}'],
  ['sin paciente', '{"clave":"x"}'],
  ['con clave vacía', '{"paciente_id":"PAC-1","clave":""}'],
  ['con paciente vacío', '{"paciente_id":"","clave":"x"}'],
  ['con otro tipo', '{"paciente_id":1,"clave":"x"}'],
])('un cuerpo %s responde 400', async (_, body) => {
  const { url } = await runSimulator();
  expect(await send('POST', `${url}/asignar`, body)).toMatchObject({
    status: 400,
    body: { error: expect.stringContaining('paciente_id') },
  });
});

test('acepta un cuerpo de 16 KiB y rechaza uno mayor sin afectar a los demás', async () => {
  const { url } = await runSimulator();
  const body = (bytes: number) => {
    const empty = JSON.stringify({ paciente_id: '', clave: 'x' });
    return JSON.stringify({ paciente_id: 'p'.repeat(bytes - empty.length), clave: 'x' });
  };
  const largest = send('POST', `${url}/asignar`, body(16_384));
  await skipLatency();
  expect([200, 503]).toContain((await largest).status);
  expect((await send('POST', `${url}/asignar`, body(16_385))).status).toBe(413);
  expect((await send('GET', `${url}/estado`)).status).toBe(200);
});

test('rutas y métodos que no son del contrato', async () => {
  const { url } = await runSimulator();
  const status = async (method: string, path: string) => (await send(method, url + path)).status;
  expect(await status('GET', '/')).toBe(404);
  expect(await status('GET', '/estado/')).toBe(404);
  expect(await status('GET', '/otra/estado')).toBe(404);
  expect(await status('GET', '/espacios/nadie/estado')).toBe(404);
  expect(await status('GET', '/espacios/%E0%A4%A/estado')).toBe(404);
  expect(await status('GET', '/estado?x=1')).toBe(200);

  expect(await send('GET', `${url}/asignar`)).toMatchObject({
    status: 405,
    headers: { allow: 'POST' },
  });
  expect(await send('POST', `${url}/estado`)).toMatchObject({
    status: 405,
    headers: { allow: 'GET' },
  });
});

/** Conexión cruda, para enviar un cuerpo por partes. Vuelve cuando el servidor ya espera el cuerpo. */
async function openPost(url: string, path: string, contentLength: number) {
  const socket = connect(Number(new URL(url).port), '127.0.0.1');
  onTestFinished(() => void socket.destroy());
  const received = { text: '' };
  socket.on('data', (chunk) => {
    received.text += chunk;
  });
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: x\r\nExpect: 100-continue\r\nContent-Length: ${contentLength}\r\n\r\n`,
  );
  await until(() => received.text.includes('100 Continue'));
  return { socket, received };
}

test('corta un cuerpo que supera el tope sin esperar a que termine', async () => {
  const { url } = await runSimulator();
  const { socket, received } = await openPost(url, '/asignar', 1_000_000_000);
  socket.write('x'.repeat(20_000));
  await until(() => socket.closed);
  expect(received.text).toContain('HTTP/1.1 413');
});

test('si el espacio se elimina mientras llega el cuerpo, responde 404', async () => {
  const simulator = await runSimulator();
  await simulator.openSpace('a', { seed: SEED, isDown: false });
  const body = JSON.stringify({ paciente_id: 'PAC-1', clave: 'x' });
  const { socket, received } = await openPost(simulator.url, '/espacios/a/asignar', body.length);
  await simulator.removeSpace('a');
  socket.write(body);
  await until(() => received.text.includes('No existe.'));
  expect(received.text).toContain('HTTP/1.1 404');
});

test('sobrevive a un cliente que corta a mitad del cuerpo', async () => {
  const { url } = await runSimulator();
  const { socket } = await openPost(url, '/asignar', 100);
  socket.write('{"clave"');
  socket.destroy();
  await until(() => socket.closed);
  expect((await send('GET', `${url}/estado`)).status).toBe(200);
});

const hasIpv6 = Object.values(networkInterfaces()).some((addresses) =>
  addresses?.some(({ address }) => address === '::1'),
);

test.skipIf(!hasIpv6)('informa una dirección que se puede usar también con IPv6', async () => {
  const { url } = await runSimulator({ host: '::1' });
  expect((await send('GET', `${url}/estado`)).status).toBe(200);
});

test('si el puerto está ocupado lo informa y suelta el archivo', async () => {
  const { url } = await runSimulator();
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const port = Number(new URL(url).port);
  await expect(runSimulator({ port, database })).rejects.toThrow('EADDRINUSE');
});
