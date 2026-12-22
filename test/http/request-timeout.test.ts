import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { connect, type Socket } from 'node:net';
import { expect, onTestFinished, test, vi } from 'vitest';
import type { LIMITS } from '../../src/application/limits.ts';
import { finish, get, open, runHttp, TURN, until } from './support.ts';

// Node mide estos plazos con su propio reloj, que no se puede reemplazar. Con 20 ms, las pruebas no
// esperan los 10 y 15 s reales.
vi.mock('../../src/application/limits.ts', async (original) => {
  const { LIMITS: limits } = await original<{ LIMITS: typeof LIMITS }>();
  return { LIMITS: { ...limits, requestTimeoutMs: 20, streamHeartbeatMs: 20 } };
});

test('una solicitud que no termina de llegar se corta a su plazo', async () => {
  const { url, application } = await runHttp();
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  onTestFinished(() => void socket.destroy());
  let received = '';
  socket.on('data', (chunk) => {
    received += chunk;
  });
  socket.write(
    `POST /api/turnos/${TURN}/eventos HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 10\r\n\r\n{`,
  );
  await until(() => socket.closed);
  expect(received).toMatch(/^HTTP\/1\.1 408 /);
  expect(application.calls).toEqual([]);
  expect((await get(url, '/api/salud')).status).toBe(200);
});

test('quien pide y no lee la respuesta se desconecta', async () => {
  const content = Buffer.alloc(1_000_000);
  const file = {
    contentType: 'text/plain',
    cacheControl: 'no-cache',
    content,
    compressed: content,
  };
  const { url } = await runHttp({ files: new Map([['/', file]]) });
  // Un cliente que no lee tampoco se entera del corte: hay que mirar la conexión del servidor.
  let connection: Socket | undefined;
  const watch = (message: unknown) => {
    connection = (message as { socket: Socket }).socket;
  };
  subscribe('http.server.request.start', watch);
  onTestFinished(() => void unsubscribe('http.server.request.start', watch));

  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname).pause();
  onTestFinished(() => void socket.destroy());
  socket.on('error', () => {});
  // Varias seguidas: Windows recibe entera una sola escritura, por grande que sea.
  socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'.repeat(50));
  await until(() => connection?.destroyed === true);
  expect((await get(url, '/api/salud')).status).toBe(200);
});

test('una respuesta que demora en estar lista no se corta', async () => {
  const { url, application } = await runHttp();
  application.receiveBatch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return application.batch;
  };
  const path = `/api/turnos/${TURN}/eventos/lote`;
  const outgoing = open(url, 'POST', path, { 'content-type': 'application/x-ndjson' });
  expect((await finish(outgoing, '{}')).status).toBe(200);
});
