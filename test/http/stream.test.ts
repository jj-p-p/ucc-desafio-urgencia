import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
import type { Board } from '../../src/contract.ts';
import { createBoardStreams } from '../../src/http/board-stream.ts';
import { FakeTimers } from '../support/fake-timers.ts';
import { board } from '../web/sample.ts';
import {
  errorOf,
  FakeApplication,
  get,
  open,
  runHttp,
  type TestHttp,
  TURN,
  until,
} from './support.ts';

const path = `/api/turnos/${TURN}/stream`;

/** Con un texto así en cada tablero, unos pocos llenan los búferes de la red. */
const MEGABYTE = 'x'.repeat(1_000_000);

interface Screen {
  readonly reply: IncomingMessage;
  readonly events: Array<{ readonly name: string; readonly data: unknown }>;
}

/** Abre el stream y lee los eventos completos que van llegando. */
function connect(url: string): Promise<Screen> {
  return new Promise((resolve, reject) => {
    const outgoing = open(url, 'GET', path);
    outgoing.on('error', reject);
    outgoing.on('response', (reply) => {
      const events: Screen['events'] = [];
      let pending = '';
      reply.setEncoding('utf8').on('data', (chunk: string) => {
        const blocks = (pending + chunk).split('\n\n');
        pending = blocks.pop() ?? '';
        for (const block of blocks) {
          const [, name = '', data = ''] = /^event: (.+)\ndata: (.+)$/.exec(block) ?? [];
          events.push({ name, data: JSON.parse(data) });
        }
      });
      // El corte de la conexión es parte de lo que se prueba.
      reply.on('error', () => {});
      resolve({ reply, events });
    });
    outgoing.end();
  });
}

const versions = ({ events }: Screen) => events.map(({ data }) => (data as Board).version);

test('envía de inmediato el tablero completo y luego cada cambio', async () => {
  const { url, application, timers } = await runHttp();
  const screen = await connect(url);
  expect(screen.reply.statusCode).toBe(200);
  expect(screen.reply.headers).toMatchObject({
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  });
  await until(() => screen.events.length === 1);
  await timers.advance(250);

  const next = board({ version: 2, siguiente_sin_box: 'PAC-204' });
  application.publish(next);
  await until(() => screen.events.length === 2);
  expect(screen.events).toEqual([
    { name: 'tablero', data: board() },
    { name: 'tablero', data: next },
  ]);
});

test('entre dos envíos pasan 250 ms y solo va el último tablero', async () => {
  const { url, application, timers } = await runHttp();
  const screen = await connect(url);
  for (const version of [2, 3, 4]) application.publish(board({ version }));
  await timers.advance(249);
  // El stream comparte proceso con la prueba: otra respuesta completa da tiempo a que llegue.
  await get(url, '/api/salud');
  expect(versions(screen)).toEqual([1]);

  await timers.advance(1);
  await until(() => screen.events.length === 2);
  application.publish(board({ version: 5 }));
  await timers.advance(249);
  await get(url, '/api/salud');
  expect(versions(screen)).toEqual([1, 4]);

  await timers.advance(1);
  await until(() => screen.events.length === 3);
  expect(versions(screen)).toEqual([1, 4, 5]);
});

test('sin cambios repite el tablero cada 15 s desde el último envío', async () => {
  const { url, application, timers } = await runHttp();
  const screen = await connect(url);
  await timers.advance(14_000);
  application.publish(board({ version: 2 }));
  await timers.advance(14_999);
  await get(url, '/api/salud');
  expect(versions(screen)).toEqual([1, 2]);

  await timers.advance(1);
  await until(() => screen.events.length === 3);
  await timers.advance(15_000);
  await until(() => screen.events.length === 4);
  expect(versions(screen)).toEqual([1, 2, 2, 2]);
});

/** Publica hasta la versión 40 en diez segundos, mientras la pantalla no lee nada. */
async function publishWhilePaused(screen: Screen, { application, timers }: TestHttp) {
  await until(() => screen.events.length === 1);
  screen.reply.pause();
  for (let version = 2; version <= 40; version++) {
    application.publish(board({ arranque: MEGABYTE, version }));
    await timers.advance(250);
  }
}

test('un cliente lento se salta versiones y termina con la última', async () => {
  const http = await runHttp();
  const screen = await connect(http.url);
  await publishWhilePaused(screen, http);
  screen.reply.resume();
  await until(() => versions(screen).at(-1) === 40);

  const received = versions(screen);
  expect(received.length).toBeLessThan(20);
  expect(received).toEqual([...new Set(received)].sort((a, b) => a - b));
});

test('un cliente que no lee nada en 15 s se desconecta', async () => {
  const http = await runHttp();
  await publishWhilePaused(await connect(http.url), http);
  expect(http.application.listeners.size).toBe(1);

  await http.timers.advance(15_000);
  await until(() => http.application.listeners.size === 0);
  expect(http.timers.pending).toBe(0);
});

test('avisa el fin del turno sin esperar el intervalo y cierra', async () => {
  const { url, application, timers } = await runHttp();
  const screen = await connect(url);
  // Queda un tablero por enviar: después del fin ya no debe salir.
  application.publish(board({ version: 2 }));
  application.end();
  await until(() => screen.reply.complete);
  expect(screen.events.map(({ name }) => name)).toEqual(['tablero', 'fin']);
  await until(() => application.listeners.size === 0);
  expect(timers.pending).toBe(0);
});

test('el fin del turno con un cliente detenido no deja la conexión para siempre', async () => {
  const http = await runHttp();
  await publishWhilePaused(await connect(http.url), http);
  http.application.end();
  await http.timers.advance(15_000);
  await until(() => http.application.listeners.size === 0);
  expect(http.timers.pending).toBe(0);
});

test('un cliente lento que vuelve a leer recibe el fin y nada después', async () => {
  const http = await runHttp();
  const screen = await connect(http.url);
  await publishWhilePaused(screen, http);
  http.application.end();
  screen.reply.resume();
  await until(() => screen.reply.complete);
  expect(screen.events.at(-1)?.name).toBe('fin');
  expect(versions(screen)).not.toContain(40);
});

test('si el fin queda en espera de la red, no se envía nada más detrás', async () => {
  const application = new FakeApplication();
  const timers = new FakeTimers();
  // Sin conexión asignada, Node guarda lo escrito: igual que una red detenida.
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  const errors: Error[] = [];
  response.on('error', (error) => errors.push(error));

  createBoardStreams(application, timers).open(TURN, response);
  application.publish(board({ version: 2 }));
  application.end();
  await timers.advance(250);
  expect(response.writableFinished).toBe(false);
  expect(errors).toEqual([]);
});

test('al irse la pantalla deja de escuchar el turno', async () => {
  const { url, application, timers } = await runHttp();
  const screen = await connect(url);
  expect(application.listeners.size).toBe(1);
  screen.reply.destroy();
  await until(() => application.listeners.size === 0);
  expect(timers.pending).toBe(0);
});

test('si la aplicación no admite la pantalla, responde un error común', async () => {
  const { url, application } = await runHttp();
  application.subscribe = () => {
    throw new ApplicationError('turno_no_encontrado', 'Ese turno no existe.');
  };
  const reply = await get(url, path);
  expect(reply.status).toBe(404);
  expect(reply.json).toEqual(errorOf('turno_no_encontrado'));
});

test('admite 200 pantallas en total y recupera el cupo de la que se va', async () => {
  const { url, application } = await runHttp();
  const screens = await Promise.all(Array.from({ length: 200 }, () => connect(url)));
  const rejected = await get(url, path);
  expect(rejected.status).toBe(503);
  expect(rejected.json).toEqual(errorOf('sin_capacidad'));
  expect(rejected.headers['retry-after']).toBe('30');

  screens[0]?.reply.destroy();
  await until(() => application.listeners.size === 199);
  expect((await connect(url)).reply.statusCode).toBe(200);
});
