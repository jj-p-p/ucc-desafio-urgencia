import { Agent, request } from 'node:http';
import { expect, onTestFinished, test } from 'vitest';
import type { BatchReceipt } from '../../src/contract.ts';
import { finish, get, open, runHttp, TURN, until } from './support.ts';

const batch = `/api/turnos/${TURN}/eventos/lote`;

test('toda respuesta lleva las cabeceras de seguridad', async () => {
  const { url } = await runHttp({
    files: new Map([
      [
        '/',
        {
          contentType: 'text/html; charset=utf-8',
          cacheControl: 'no-cache',
          content: Buffer.from('a'),
          compressed: Buffer.from('a'),
        },
      ],
    ]),
  });
  const paths = ['/', '/api/salud', '/nada', '/%', `/api/turnos/${TURN}/stream`];
  for (const path of paths) {
    const headers = await new Promise((resolve) => {
      const outgoing = open(url, 'GET', path);
      outgoing.on('response', (reply) => {
        resolve(reply.headers);
        reply.on('error', () => {});
        reply.destroy();
      });
      outgoing.end();
    });
    expect(headers, path).toMatchObject({
      'content-security-policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; " +
        "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': 'same-origin',
    });
  }
});

test('un puerto ocupado se informa a quien lo pidió', async () => {
  const { url } = await runHttp();
  await expect(runHttp({ port: Number(new URL(url).port) })).rejects.toMatchObject({
    code: 'EADDRINUSE',
    message: `No se pudo escuchar en ${new URL(url).host}: otro programa ya usa ese puerto`,
  });
});

test('la dirección sirve también con IPv6', async ({ skip }) => {
  const running = await runHttp({ host: '::1' }).catch((error: { code?: string }) => {
    if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') skip('Sin IPv6.');
    throw error;
  });
  expect(running.url).toMatch(/^http:\/\/\[::1\]:\d+$/);
  expect((await fetch(`${running.url}/api/salud`)).status).toBe(200);
});

test('al cerrar termina lo que está en curso y no espera a las conexiones sin uso', async () => {
  const http = await runHttp();
  const { url, application } = http;
  let complete = (_: BatchReceipt) => {};
  let started = false;
  application.receiveBatch = () => {
    started = true;
    return new Promise((resolve) => {
      complete = resolve;
    });
  };
  // Como un navegador, ambas solicitudes piden conservar la conexión.
  const agent = new Agent({ keepAlive: true });
  onTestFinished(() => agent.destroy());
  await finish(request(`${url}/api/salud`, { agent }));
  const pending = finish(
    request(`${url}${batch}`, {
      agent: new Agent({ keepAlive: true }),
      method: 'POST',
      headers: { 'content-type': 'application/x-ndjson' },
    }),
    '{}',
  );
  await until(() => started);

  let closed = false;
  const closing = http.close().then(() => {
    closed = true;
  });
  await expect(get(url, '/api/salud')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  expect(closed).toBe(false);

  complete(application.batch);
  expect(await pending).toMatchObject({ status: 200, json: application.batch });
  await closing;
  expect(http.timers.pending).toBe(0);
});

test('al cerrar corta los streams sin decir que el turno terminó', async () => {
  const http = await runHttp();
  let received = '';
  let cut = false;
  const outgoing = open(http.url, 'GET', `/api/turnos/${TURN}/stream`);
  outgoing.on('response', (reply) => {
    reply.on('data', (chunk) => {
      received += chunk;
    });
    reply.on('error', () => {});
    reply.on('close', () => {
      cut = true;
    });
  });
  outgoing.end();
  await until(() => received.endsWith('\n\n'));

  await http.close();
  await until(() => cut);
  expect(received).not.toContain('event: fin');
  expect(http.application.listeners.size).toBe(0);
});

test('lo que no termina en 5 s se corta para poder cerrar', async () => {
  const http = await runHttp();
  let started = false;
  http.application.receiveBatch = () => {
    started = true;
    return new Promise(() => {});
  };
  const pending = finish(
    open(http.url, 'POST', batch, { 'content-type': 'application/x-ndjson' }),
    '{}',
  );
  pending.catch(() => {});
  await until(() => started);

  let closed = false;
  const closing = http.close().then(() => {
    closed = true;
  });
  await http.timers.advance(4_999);
  expect(closed).toBe(false);
  await http.timers.advance(1);
  await closing;
  await expect(pending).rejects.toMatchObject({ code: 'ECONNRESET' });
});

test('cerrar dos veces espera el mismo cierre', async () => {
  const http = await runHttp();
  await Promise.all([http.close(), http.close()]);
  await expect(get(http.url, '/api/salud')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
});
