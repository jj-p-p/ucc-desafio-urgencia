import { connect } from 'node:net';
import { expect, onTestFinished, test, vi } from 'vitest';
import type { LIMITS } from '../../src/application/limits.ts';
import { get, runHttp, TURN, until } from './support.ts';

// Node mide este plazo con su propio reloj, que no se puede reemplazar. Con 20 ms, la prueba no
// espera los 10 s reales.
vi.mock('../../src/application/limits.ts', async (original) => {
  const { LIMITS: limits } = await original<{ LIMITS: typeof LIMITS }>();
  return { LIMITS: { ...limits, requestTimeoutMs: 20 } };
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
