import { expect, test, vi } from 'vitest';
import { ApplicationError, CLOSING_TEXT } from '../../src/application/errors.ts';
import { ERROR_STATUS, type ErrorCode } from '../../src/contract.ts';
import { alert, board, receipt } from '../web/sample.ts';
import { errorOf, finish, get, open, runHttp, sendJson, TURN } from './support.ts';

const base = `/api/turnos/${TURN}`;
const event = { event_id: 'EV-1', tipo: 'llegada' };
const lines = '{"event_id":"EV-1"}\n{"event_id":"EV-2"}\n';

test.each([
  ['POST', '/api/turnos', { datos: 'oficial' }, 201, ['createTurn', { datos: 'oficial' }]],
  ['DELETE', base, undefined, 204, ['removeTurn', TURN]],
  ['GET', `${base}/tablero`, undefined, 200, ['board', TURN]],
  ['GET', `${base}/cola`, undefined, 200, ['queue', TURN, undefined]],
  [
    'GET',
    `${base}/cola?corte=2026-12-16T11:05`,
    undefined,
    200,
    ['queue', TURN, '2026-12-16T11:05'],
  ],
  ['GET', `${base}/cola?corte=`, undefined, 200, ['queue', TURN, '']],
  ['GET', `${base}/cola?corte=a?b`, undefined, 200, ['queue', TURN, 'a?b']],
  ['POST', `${base}/eventos`, event, 201, ['receive', TURN, event]],
  ['POST', `${base}/eventos/lote`, lines, 200, ['receiveBatch', TURN, lines]],
  ['GET', `${base}/pacientes/PAC-204`, undefined, 200, ['patient', TURN, 'PAC-204']],
  ['POST', `${base}/pacientes/PAC-204/asignacion`, undefined, 202, ['requestBox', TURN, 'PAC-204']],
  [
    'POST',
    `${base}/asignaciones/2026-12-16%3APAC-204%3AEV-0004/cierre`,
    undefined,
    200,
    ['confirmRelease', TURN, '2026-12-16:PAC-204:EV-0004'],
  ],
  ['GET', `${base}/bitacora`, undefined, 200, ['log', TURN, 0, 200]],
  ['GET', `${base}/bitacora?desde=40&limite=10`, undefined, 200, ['log', TURN, 40, 10]],
  ['GET', `${base}/bitacora?desde=0&limite=200`, undefined, 200, ['log', TURN, 0, 200]],
  ['GET', `${base}/bitacora?orden=desc`, undefined, 200, ['newestLog', TURN, null, 200]],
  [
    'GET',
    `${base}/bitacora?orden=desc&desde=40&limite=10`,
    undefined,
    200,
    ['newestLog', TURN, 40, 10],
  ],
  ['GET', `${base}/metricas`, undefined, 200, ['metrics', TURN]],
  ['GET', `${base}/relevo`, undefined, 200, ['handover', TURN, undefined]],
  ['GET', `${base}/relevo?desde=x`, undefined, 200, ['handover', TURN, 'x']],
  ['PUT', `${base}/reloj`, { accion: 'pausar' }, 200, ['controlClock', TURN, { accion: 'pausar' }]],
  ['PUT', `${base}/simulador`, { caido: true }, 200, ['controlSimulator', TURN, { caido: true }]],
])('%s %s', async (method, path, body, status, call) => {
  const { url, application } = await runHttp();
  const reply =
    typeof body === 'string'
      ? await finish(open(url, method, path, { 'content-type': 'application/x-ndjson' }), body)
      : body
        ? await sendJson(url, method, path, body)
        : await finish(open(url, method, path));

  expect(reply.status).toBe(status);
  expect(reply.headers['cache-control']).toBe('no-store');
  expect(application.calls).toEqual([call]);

  // Lo que devuelve la aplicación llega igual al cliente.
  const [name, ...args] = call as [keyof typeof application, ...unknown[]];
  const answer = await (application[name] as (...args: unknown[]) => unknown)(...args);
  expect(reply.json).toEqual(answer ?? null);
  expect(reply.headers['content-type']).toBe(
    status === 204 ? undefined : 'application/json; charset=utf-8',
  );
});

const orders = [
  [`${base}/pacientes/PAC-204/llegada`, 'registerArrival', 'PAC-204'],
  [`${base}/pacientes/PAC-204/triage`, 'registerTriage', 'PAC-204'],
  [`${base}/pacientes/PAC-204/atencion`, 'startCare', 'PAC-204'],
  [`${base}/pacientes/PAC-204/salida`, 'endCare', 'PAC-204'],
  [`${base}/eventos/tablero-1/anulacion`, 'annul', 'tablero-1'],
  [`${base}/pacientes/PAC-204/aclaracion`, 'clarify', 'PAC-204'],
  [`${base}/pacientes/PAC-204/permanencia`, 'confirmStay', 'PAC-204'],
] as const;

test.each(orders)(
  'POST %s responde 201 si cambió algo y 200 si ya era así',
  async (path, name, id) => {
    const { url, application } = await runHttp();
    const body = { visita: 'EV-1:0' };
    expect(await sendJson(url, 'POST', path, body)).toMatchObject({
      status: 201,
      json: application.order.response,
    });
    application.order = { ...application.order, isNew: false };
    expect((await sendJson(url, 'POST', path, body)).status).toBe(200);
    const call = [name, TURN, id, body];
    expect(application.calls).toEqual([call, call]);
  },
);

test('extender responde 201 con el tablero, y 200 si otra pantalla ya lo hizo', async () => {
  const { url, application } = await runHttp();
  const extend = () => sendJson(url, 'POST', `${base}/extension`, { fin: '2026-12-17T06:00' });
  expect(await extend()).toMatchObject({ status: 201, json: application.current });
  application.order = { ...application.order, isNew: false };
  expect(await extend()).toMatchObject({ status: 200, json: application.current });
  expect(application.calls[0]).toEqual(['extend', TURN, { fin: '2026-12-17T06:00' }]);
});

test('una falla interna con su propia frase la conserva, y su causa queda en el registro', async () => {
  const { url, application, logged } = await runHttp();
  application.extend = () => {
    throw new ApplicationError('error_interno', 'No se extendió el turno.', [], {
      cause: new Error(`Disco lleno en ${TURN}`),
    });
  };
  const reply = await sendJson(url, 'POST', `${base}/extension`, {});
  expect(reply).toMatchObject({
    status: 500,
    json: errorOf('error_interno', 'No se extendió el turno.'),
  });
  expect(logged).toMatchObject([
    ['Error interno al responder', { error: expect.stringContaining('Disco lleno en :turno') }],
  ]);
});

test('la salud informa los turnos activos', async () => {
  const { url } = await runHttp();
  expect(await get(url, '/api/salud')).toMatchObject({
    status: 200,
    json: { estado: 'ok', turnos_activos: 3 },
  });
});

test.each([
  ['aceptado', 201],
  ['duplicado', 200],
  ['rechazado', 409],
] as const)('un evento %s responde %d con su recibo', async (resultado, status) => {
  const { url, application } = await runHttp();
  const answer = receipt({ resultado, codigo_rechazo: 'sin_triage' });
  application.receive = () => answer;
  const reply = await sendJson(url, 'POST', `${base}/eventos`, event);
  expect(reply).toMatchObject({ status, json: answer });
});

test('conserva los textos con tildes', async () => {
  const { url, application } = await runHttp();
  application.current = board({ alertas: [alert({ mensaje: 'Superó 10 min: atención' })] });
  const reply = await get(url, `${base}/tablero`);
  expect(reply.json).toEqual(application.current);
});

test.each(Object.entries(ERROR_STATUS))('el error %s responde %d', async (code, status) => {
  const { url, application, logged } = await runHttp();
  application.board = () => {
    throw new ApplicationError(code as ErrorCode, 'Qué pasó.', ['uno', 'dos']);
  };
  const reply = await get(url, `${base}/tablero`);
  expect(reply.status).toBe(status);
  expect(reply.json).toEqual({
    error: { codigo: code, mensaje: 'Qué pasó.', detalles: ['uno', 'dos'] },
  });
  expect(reply.headers['retry-after']).toBe(status === 429 || status === 503 ? '30' : undefined);
  expect(logged).toEqual([]);
});

test('una falla interna no muestra detalles y se registra sin el identificador del turno', async () => {
  const { url, application, logged } = await runHttp();
  const fail = () => {
    throw new Error(`disco lleno en ${TURN}`);
  };
  application.board = fail;
  application.receiveBatch = async () => fail();

  const answers = [
    await get(url, `${base}/tablero`),
    await finish(
      open(url, 'POST', `${base}/eventos/lote`, { 'content-type': 'application/x-ndjson' }),
      lines,
    ),
  ];
  for (const reply of answers) {
    expect(reply.status).toBe(500);
    expect(reply.bytes.toString()).not.toContain('disco');
  }
  // A quien envió algo le importa saber que no quedó.
  expect(answers.map(({ json }) => json)).toEqual([
    errorOf('error_interno', 'Algo falló en la aplicación. Intenta otra vez.'),
    errorOf('error_interno', 'No se guardó: algo falló en la aplicación. Intenta otra vez.'),
  ]);
  expect(logged).toMatchObject([
    [expect.any(String), { metodo: 'GET', ruta: '/api/turnos/:turno/tablero' }],
    [expect.any(String), { metodo: 'POST', ruta: '/api/turnos/:turno/eventos/lote' }],
  ]);
  expect(JSON.stringify(logged)).toContain('disco lleno en :turno');
  expect(JSON.stringify(logged)).not.toContain(TURN);
});

test('al cerrarse, una orden dice que no se guardó y una lectura no', async () => {
  const { url, application } = await runHttp();
  const closing = () => {
    throw new ApplicationError('sin_capacidad', CLOSING_TEXT);
  };
  application.board = closing;
  application.registerArrival = closing;
  expect((await get(url, `${base}/tablero`)).json).toEqual(
    errorOf('sin_capacidad', 'La aplicación se está cerrando. Intenta otra vez en unos minutos.'),
  );
  expect((await sendJson(url, 'POST', `${base}/pacientes/P/llegada`, {})).json).toEqual(
    errorOf(
      'sin_capacidad',
      'No se guardó: la aplicación se está cerrando. Intenta otra vez en unos minutos.',
    ),
  );
});

test('una falla interna en una ruta sin turno conserva su texto en el registro', async () => {
  const { url, application, logged } = await runHttp();
  vi.spyOn(application, 'activeTurns').mockImplementation(() => {
    throw new Error('disco lleno');
  });
  expect((await get(url, '/api/salud')).status).toBe(500);
  expect(JSON.stringify(logged)).toContain('disco lleno');
});

test('una falla al entregar la web también se responde y se registra', async () => {
  const broken = {
    contentType: 'text/html',
    cacheControl: 'no-cache',
    compressed: Buffer.from(''),
    get content(): Buffer {
      throw new Error('disco lleno');
    },
  };
  const { url, logged } = await runHttp({ files: new Map([['/', broken]]) });
  const reply = await get(url, '/');
  expect(reply.status).toBe(500);
  expect(reply.json).toEqual(errorOf('error_interno'));
  expect(JSON.stringify(logged)).toContain('disco lleno');
});

test.each([
  ['POST', '/api/salud', 'GET'],
  ['HEAD', '/api/salud', 'GET'],
  ['GET', '/api/turnos', 'POST'],
  ['GET', base, 'DELETE'],
  ['DELETE', `${base}/tablero`, 'GET'],
  ['HEAD', `${base}/stream`, 'GET'],
  ['POST', `${base}/reloj`, 'PUT'],
  ['OPTIONS', `${base}/eventos`, 'POST'],
])('%s %s responde 405 y dice cuál usar', async (method, path, allowed) => {
  const { url, application } = await runHttp();
  const reply = await finish(open(url, method, path));
  expect(reply.status).toBe(405);
  expect(reply.headers.allow).toBe(allowed);
  if (method !== 'HEAD') expect(reply.json).toEqual(errorOf('metodo_no_permitido', allowed));
  expect(application.calls).toEqual([]);
});

test.each([
  '/api',
  '/api/',
  '/api/otra',
  '/api/salud/',
  '/api/turnos/',
  '/api/turnos//tablero',
  `${base}/tablero/`,
  `${base}/pacientes/`,
  `${base}/pacientes/PAC-1/otra`,
  '/otra/salud',
  '/',
])('GET %s no existe', async (path) => {
  const { url } = await runHttp();
  const reply = await get(url, path);
  expect(reply.status).toBe(404);
  expect(reply.json).toEqual(errorOf('no_encontrado'));
});

test('cada segmento se decodifica una sola vez y después de separar la ruta', async () => {
  const { url, application } = await runHttp();
  await get(url, `${base}/pacientes/PAC%2D1`);
  await get(url, `${base}/pacientes/PAC%252D1`);
  await get(url, `${base}/pacientes/a%2Fasignacion`);
  await get(url, `${base}/pacientes/a%3Fb?c`);
  expect(application.calls.map((call) => call[2])).toEqual([
    'PAC-1',
    'PAC%2D1',
    'a/asignacion',
    'a?b',
  ]);
});

test.each(['%', '%zz', '%E0%A4%A'])(
  'un segmento mal codificado, %s, responde 400',
  async (text) => {
    const { url, application } = await runHttp();
    for (const path of [`${base}/pacientes/${text}`, `/assets/${text}`]) {
      const reply = await get(url, path);
      expect(reply.status).toBe(400);
      expect(reply.json).toEqual(errorOf('solicitud_invalida'));
    }
    expect(application.calls).toEqual([]);
  },
);

test.each([
  ['desde=-1', 'desde debe ser un número entero desde 0'],
  ['desde=1.5', 'desde'],
  ['desde=', 'desde'],
  ['desde=1e3', 'desde'],
  ['desde=9007199254740992', 'desde'],
  ['limite=0', 'limite debe ser un número entero de 1 a 200'],
  ['limite=201', 'limite'],
  ['limite=todas', 'limite'],
  ['orden=asc', 'orden solo puede ser desc.'],
  ['orden=desc&desde=-1', 'desde'],
])('la bitácora no acepta %s', async (query, message) => {
  const { url, application } = await runHttp();
  const reply = await get(url, `${base}/bitacora?${query}`);
  expect(reply.status).toBe(400);
  expect(reply.json).toEqual(errorOf('solicitud_invalida', message));
  expect(application.calls).toEqual([]);
});
