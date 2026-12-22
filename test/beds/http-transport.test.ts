import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { expect, onTestFinished, test } from 'vitest';
import { createHttpTransport } from '../../src/beds/http-transport.ts';
import { REQUEST } from './support.ts';

const never = new AbortController().signal;

interface Received {
  readonly line: string;
  readonly type: string | undefined;
  readonly body: string;
}

/** Servidor propio de la prueba, para responder cosas que el simulador nunca responde. */
async function serve(answer: (response: ServerResponse, request: IncomingMessage) => void) {
  const received: Received[] = [];
  const server = createServer(async (request, response) => {
    received.push({
      line: `${request.method} ${request.url}`,
      type: request.headers['content-type'],
      body: await text(request),
    });
    answer(response, request);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { transport: createHttpTransport(`http://127.0.0.1:${port}/base`), received };
}

test('pide el box con el formato del contrato y devuelve la respuesta sin interpretarla', async () => {
  const { transport, received } = await serve((response) => {
    response.writeHead(503).end('{"error":"x"}');
  });
  expect(await transport.assign(REQUEST, never)).toEqual({ status: 503, body: { error: 'x' } });
  expect(received).toEqual([
    {
      line: 'POST /base/asignar',
      type: 'application/json',
      body: JSON.stringify({ paciente_id: REQUEST.patientId, clave: REQUEST.key }),
    },
  ]);
});

test('consulta el estado', async () => {
  const { transport, received } = await serve((response) => response.end('{"asignaciones":[]}'));
  expect(await transport.list(never)).toEqual({ status: 200, body: { asignaciones: [] } });
  expect(received).toMatchObject([{ line: 'GET /base/estado', type: undefined, body: '' }]);
});

test.each(['', '<html>'])('un cuerpo que no es JSON llega como null: "%s"', async (body) => {
  const { transport } = await serve((response) => response.end(body));
  expect(await transport.assign(REQUEST, never)).toEqual({ status: 200, body: null });
});

test('no sigue redirecciones', async () => {
  const { transport, received } = await serve((response) => {
    response.writeHead(307, { location: '/otro' }).end();
  });
  expect(await transport.assign(REQUEST, never)).toMatchObject({ status: 307 });
  expect(await transport.list(never)).toMatchObject({ status: 307 });
  expect(received.map((request) => request.line)).toEqual([
    'POST /base/asignar',
    'GET /base/estado',
  ]);
});

test.each([408, 421, 429, 503])(
  'un %d llega tal cual: el transporte no repite nada',
  async (status) => {
    const { transport, received } = await serve((response) => {
      response.writeHead(status).end();
    });
    expect(await transport.assign(REQUEST, never)).toEqual({ status, body: null });
    expect(await transport.list(never)).toEqual({ status, body: null });
    expect(received).toHaveLength(2);
  },
);

test('pide cerrar la conexión: no deja ninguna abierta a la espera de otro intento', async () => {
  const { transport } = await serve((response, request) => {
    response.end(JSON.stringify(request.headers.connection));
  });
  expect(await transport.assign(REQUEST, never)).toEqual({ status: 200, body: 'close' });
  expect(await transport.list(never)).toEqual({ status: 200, body: 'close' });
});

test('una respuesta cortada a la mitad es una falla, no un cuerpo inválido', async () => {
  const { transport } = await serve((response) => {
    response.writeHead(200, { 'content-length': '100' });
    response.write('{"box"', () => response.destroy());
  });
  await expect(transport.assign(REQUEST, never)).rejects.toThrow();
});

test('un cambio de protocolo es una falla y corta la conexión', async () => {
  const cut = Promise.withResolvers<void>();
  const { transport } = await serve((response, request) => {
    request.socket.on('close', cut.resolve);
    response.writeHead(101, { connection: 'upgrade', upgrade: 'otro' }).flushHeaders();
  });
  await expect(transport.assign(REQUEST, never)).rejects.toThrow('protocolo');
  await cut.promise;
});

test.each(['assign', 'list'] as const)('al abortar corta la conexión: %s', async (operation) => {
  const abort = new AbortController();
  const cut = Promise.withResolvers<void>();
  // Ya envió las cabeceras: el aborto también debe cortar la lectura del cuerpo.
  const { transport } = await serve((response) => {
    response.on('close', cut.resolve);
    response.write('{', () => abort.abort());
  });
  const reply =
    operation === 'assign' ? transport.assign(REQUEST, abort.signal) : transport.list(abort.signal);
  await expect(reply).rejects.toThrow();
  await cut.promise;
});
