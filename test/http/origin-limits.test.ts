import type { IncomingMessage } from 'node:http';
import { expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
import { originOf } from '../../src/http/request.ts';
import { errorOf, get, runHttp, sendJson } from './support.ts';

const from = (address: string) => ({ 'x-forwarded-for': address });

async function repeat(times: number, task: () => Promise<{ status: number }>): Promise<number[]> {
  const statuses = new Set<number>();
  for (let done = 0; done < times; done += 50) {
    const group = Array.from({ length: Math.min(50, times - done) }, task);
    for (const { status } of await Promise.all(group)) statuses.add(status);
  }
  return [...statuses];
}

test('admite 600 solicitudes por minuto de un origen y dice cuánto esperar', async () => {
  const { url, timers, application } = await runHttp({ trustProxy: true });
  const request = (address = '10.0.0.1') => get(url, '/api/turnos/a/tablero', from(address));

  await request('10.0.0.2');
  await timers.advance(10_000);
  expect(await repeat(600, () => request())).toEqual([200]);
  await timers.advance(59_001);

  const rejected = await request();
  expect(rejected.status).toBe(429);
  expect(rejected.json).toEqual(errorOf('demasiadas_solicitudes'));
  expect(rejected.headers['retry-after']).toBe('1');
  expect(application.calls).toHaveLength(601);
  expect((await request('10.0.0.2')).status).toBe(200);

  await timers.advance(999);
  // Vuelve a caber el minuto completo, no solo una.
  expect(await repeat(600, () => request())).toEqual([200]);
  expect((await request()).status).toBe(429);
});

test('con el tope gastado, la página igual abre y puede explicarlo', async () => {
  const page = { contentType: 'text/html', cacheControl: 'no-cache', content: Buffer.from('hola') };
  const files = new Map([['/index.html', { ...page, compressed: page.content }]]);
  const { url } = await runHttp({ files });
  expect(await repeat(650, () => get(url, '/cola'))).toEqual([200]);
  expect(await repeat(600, () => get(url, '/api/salud'))).toEqual([200]);
  expect((await get(url, '/api/salud')).status).toBe(429);
  expect((await get(url, '/cola')).status).toBe(200);
});

test('el tope vale también para las direcciones que no existen', async () => {
  const { url } = await runHttp();
  expect(await repeat(600, () => get(url, '/nada'))).toEqual([404]);
  expect((await get(url, '/nada')).status).toBe(429);
  const read = await get(url, '/api/salud');
  expect(read).toMatchObject({
    status: 429,
    json: errorOf('demasiadas_solicitudes', 'Tu red envió demasiado a la vez. Intenta otra vez'),
  });
  const sent = await sendJson(url, 'POST', '/api/turnos', {});
  expect(sent.json).toEqual(
    errorOf('demasiadas_solicitudes', 'No se guardó: tu red envió demasiado a la vez.'),
  );
});

test('admite 60 turnos nuevos por hora de un origen, sin contar los que fallan', async () => {
  const { url, timers, application } = await runHttp({ trustProxy: true });
  const create = (address = '10.0.0.1') =>
    sendJson(url, 'POST', '/api/turnos', { datos: 'oficial' }, from(address));

  const createTurn = application.createTurn;
  application.createTurn = () => {
    throw new ApplicationError('solicitud_invalida', 'Falta el inicio.');
  };
  expect(await repeat(65, () => create())).toEqual([400]);
  application.createTurn = createTurn;

  expect(await repeat(60, () => create())).toEqual([201]);
  const rejected = await create();
  expect(rejected.status).toBe(429);
  expect(rejected.json).toEqual({
    error: {
      codigo: 'demasiadas_solicitudes',
      mensaje: 'Tu red abrió demasiados turnos. Intenta en 60 minutos.',
    },
  });
  expect(rejected.headers['retry-after']).toBe('3600');
  expect(application.calls).toHaveLength(60);
  expect((await create('10.0.0.2')).status).toBe(201);
  // El resto del servicio sigue disponible para ese origen.
  expect((await get(url, '/api/salud', from('10.0.0.1'))).status).toBe(200);

  await timers.advance(3_599_999);
  expect((await create()).json).toMatchObject({
    error: { mensaje: 'Tu red abrió demasiados turnos. Intenta en 1 minuto.' },
  });
  await timers.advance(1);
  expect((await create()).status).toBe(201);
});

test('sin intermediario, cada dirección de red tiene su propio cupo', () => {
  const from = (remoteAddress: string) =>
    originOf({ headers: {}, socket: { remoteAddress } } as IncomingMessage, false);
  expect([from('10.0.0.1'), from('10.0.0.2')]).toEqual(['10.0.0.1', '10.0.0.2']);
});

test('sin intermediario de confianza, X-Forwarded-For no cambia el origen', async () => {
  const { url } = await runHttp();
  let number = 0;
  const create = () =>
    sendJson(url, 'POST', '/api/turnos', { datos: 'oficial' }, from(`10.0.0.${number++}`));
  expect(await repeat(60, create)).toEqual([201]);
  expect((await create()).status).toBe(429);
});

test('con intermediario vale la última dirección, que es la que él agregó', async () => {
  const { url } = await runHttp({ trustProxy: true });
  let number = 0;
  const create = (address: string) =>
    sendJson(url, 'POST', '/api/turnos', { datos: 'oficial' }, from(address));
  expect(await repeat(60, () => create(`1.1.1.${number++}, 10.0.0.1`))).toEqual([201]);
  expect((await create('10.0.0.1')).status).toBe(429);
  expect((await create('10.0.0.1, 10.0.0.2')).status).toBe(201);
});

test('con intermediario y sin la cabecera, el origen es la conexión', async () => {
  const { url } = await runHttp({ trustProxy: true });
  const create = (headers = {}) =>
    sendJson(url, 'POST', '/api/turnos', { datos: 'oficial' }, headers);
  expect(await repeat(60, () => create())).toEqual([201]);
  expect((await create()).status).toBe(429);
  expect((await create(from('127.0.0.1'))).status).toBe(429);
  expect((await create(from('10.0.0.1'))).status).toBe(201);
});

test.each([
  ['el mismo bloque /64', '2001:db8:0:7::1', '2001:DB8:0:7:ffff:1:2:3', 429],
  ['la misma dirección con otra escritura', '2001:db8::7:0:0:0:1', '2001:0db8:0:0007:0::1', 429],
  ['otra interfaz de la red local', 'fe80::1%eth0', 'fe80::2%eth1', 429],
  ['otro bloque /64', '2001:db8:0:7::1', '2001:db8:0:8::1', 201],
  ['la misma dirección IPv4 dentro de IPv6', '10.0.0.1', '::ffff:10.0.0.1', 429],
  ['la misma dirección IPv4 en hexadecimal', '10.0.200.1', '::ffff:a00:c801', 429],
  ['otra dirección IPv4 dentro de IPv6', '::ffff:10.0.0.1', '::ffff:10.0.0.2', 201],
])('con el cupo agotado, %s responde lo que corresponde', async (_, first, second, status) => {
  const { url } = await runHttp({ trustProxy: true });
  const create = (address: string) =>
    sendJson(url, 'POST', '/api/turnos', { datos: 'oficial' }, from(address));
  expect(await repeat(60, () => create(first))).toEqual([201]);
  expect((await create(second)).status).toBe(status);
});
