import { describe, expect, onTestFinished, test, vi } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { type Api, ApiError, createApi, errorText, openStream } from '../../web/src/lib/api.ts';
import { board, receipt } from './sample.ts';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function apiWith(answer: () => Response | Promise<Response>) {
  const fetcher = vi.fn<typeof fetch>(async () => answer());
  return { api: createApi(fetcher), fetcher };
}

async function failure(work: Promise<unknown>): Promise<ApiError> {
  const error = await work.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ApiError)) throw new Error('Se esperaba un ApiError');
  return error;
}

describe('solicitudes', () => {
  test('cada orden usa el método, la ruta y el cuerpo del contrato', async () => {
    const { api, fetcher } = apiWith(() => json(200, {}));
    await api.createTurn({ datos: 'oficial' });
    await api.board('t');
    await api.sendBatch('t', '{"a":1}\n');
    await api.patient('t', 'PAC-1');
    await api.requestBox('t', 'PAC-1');
    await api.confirmRelease('t', '2026-12-16:PAC-1:EV-1');
    await api.metrics('t');
    await api.controlClock('t', { accion: 'pausar' });
    await api.controlSimulator('t', { caido: true });
    const calls = fetcher.mock.calls.map(([url, init]) => [
      init?.method,
      url,
      init?.body ?? null,
      new Headers(init?.headers).get('Content-Type'),
    ]);
    const type = 'application/json';
    expect(calls).toEqual([
      ['POST', '/api/turnos', '{"datos":"oficial"}', type],
      ['GET', '/api/turnos/t/tablero', null, null],
      ['POST', '/api/turnos/t/eventos/lote', '{"a":1}\n', 'application/x-ndjson'],
      ['GET', '/api/turnos/t/pacientes/PAC-1', null, null],
      ['POST', '/api/turnos/t/pacientes/PAC-1/asignacion', null, null],
      ['POST', '/api/turnos/t/asignaciones/2026-12-16%3APAC-1%3AEV-1/cierre', null, null],
      ['GET', '/api/turnos/t/metricas', null, null],
      ['PUT', '/api/turnos/t/reloj', '{"accion":"pausar"}', type],
      ['PUT', '/api/turnos/t/simulador', '{"caido":true}', type],
    ]);
  });

  test('en el navegador usa su propio fetch, con el objeto global que este exige', async () => {
    const native = vi.fn(async function (this: unknown, _input: unknown, _init?: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return json(200, board());
    });
    vi.stubGlobal('fetch', native);
    onTestFinished(() => void vi.unstubAllGlobals());
    expect(await createApi().board('t')).toEqual(board());
    expect(native.mock.calls[0]).toMatchObject(['/api/turnos/t/tablero', { method: 'GET' }]);
  });

  test('un identificador raro no puede salirse de su lugar en la ruta', async () => {
    const { api, fetcher } = apiWith(() => json(200, {}));
    await api.board('../salud?x');
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/turnos/..%2Fsalud%3Fx/tablero');
  });

  test('un evento rechazado con 409 es una respuesta normal, no una falla', async () => {
    const rejected = receipt({ resultado: 'rechazado', codigo_rechazo: 'sin_llegada' });
    const { api, fetcher } = apiWith(() => json(409, rejected));
    const event = {
      event_id: 'EV-1',
      paciente_id: 'PAC-1',
      tipo: 'alta',
      fecha_hora: '2026-12-16T10:00',
    } as const;
    await expect(api.sendEvent('t', event)).resolves.toEqual(rejected);
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/turnos/t/eventos');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(event),
    });
  });
});

describe('órdenes de una persona', () => {
  const visita = 'EV-1:0';
  test.each<[string, (api: Api) => Promise<{ cambio: boolean }>, string]>([
    ['llegada', (api) => api.arrival('t', 'PAC-1', {}), 'pacientes/PAC-1/llegada'],
    [
      'triage',
      (api) => api.triage('t', 'PAC-1', { visita, categoria: 2 }),
      'pacientes/PAC-1/triage',
    ],
    ['paso', (api) => api.care('t', 'PAC-1', { visita, box: 'B' }), 'pacientes/PAC-1/atencion'],
    [
      'salida',
      (api) => api.discharge('t', 'PAC-1', { visita, tipo: 'alta' }),
      'pacientes/PAC-1/salida',
    ],
    [
      'llamado',
      (api) => api.call('t', 'PAC-1', { visita, box: 'B', vez: 1 }),
      'pacientes/PAC-1/llamado',
    ],
    ['extensión', (api) => api.extend('t', '2026-12-17T06:00'), 'extension'],
    [
      'anulación',
      (api) => api.annul('t', 'a/b', { motivo: 'no_entro' }),
      'eventos/a%2Fb/anulacion',
    ],
  ])('%s: distingue lo que cambió de lo que ya estaba así', async (_, send, path) => {
    const { api, fetcher } = apiWith(() => json(201, {}));
    expect((await send(api)).cambio).toBe(true);
    expect(fetcher.mock.calls[0]).toMatchObject([`/api/turnos/t/${path}`, { method: 'POST' }]);
    expect((await send(apiWith(() => json(200, {})).api)).cambio).toBe(false);
  });
});

describe('errores', () => {
  test('muestra el mensaje del servicio con sus detalles', async () => {
    const { api } = apiWith(() =>
      json(409, {
        error: {
          codigo: 'estado_no_permite',
          mensaje: 'No está en la cola.',
          detalles: ['Ya salió.'],
        },
      }),
    );
    const error = await failure(api.requestBox('t', 'PAC-1'));
    expect(error.code).toBe('estado_no_permite');
    expect(errorText(error)).toBe('No está en la cola. Ya salió.');
  });

  test('ante demasiadas solicitudes solo el servicio dice cuánto esperar, y la sesión lo respeta', async () => {
    const body = {
      error: { codigo: 'demasiadas_solicitudes', mensaje: 'Demasiadas solicitudes.' },
    };
    const { api } = apiWith(() => json(429, body, { 'Retry-After': '30' }));
    const error = await failure(api.board('t'));
    expect(errorText(error)).toBe('Demasiadas solicitudes.');
    expect(error.retryAfterSeconds).toBe(30);
  });

  test.each<[string, () => Response | Promise<Response>]>([
    ['sin red', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['con una página de un intermediario', () => new Response('<h1>x</h1>', { status: 500 })],
    ['con un texto JSON de un intermediario', () => json(502, 'Bad Gateway')],
  ])('%s, no hay conexión', async (_, answer) => {
    const error = await failure(apiWith(answer).api.board('t'));
    expect(error.code).toBe('sin_conexion');
    expect(errorText(error)).toContain('No hay conexión');
  });

  test.each([
    ['correcta que no es JSON', () => new Response('<!doctype html>', { status: 200 })],
    ['404 con otro formato', () => json(404, { message: 'no route' })],
  ])('una respuesta %s no pasa por buena', async (_, answer) => {
    const error = await failure(apiWith(answer).api.board('t'));
    expect(error.code).toBe('respuesta_invalida');
    expect(errorText(error)).toContain('inesperado');
  });

  test('si el servicio no contesta deja de esperar, y a un lote le da más tiempo', async () => {
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      limits.push(milliseconds);
      return AbortSignal.abort();
    });
    const api = createApi(async (_, init) => {
      init?.signal?.throwIfAborted();
      return json(200, {});
    });
    expect((await failure(api.board('t'))).code).toBe('sin_conexion');
    expect((await failure(api.sendBatch('t', ''))).code).toBe('sin_conexion');
    const [normal = 0, batch = 0] = limits;
    expect(batch).toBeGreaterThan(normal);
  });

  test('si la respuesta se corta a la mitad, no hay conexión', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new TypeError('terminated'));
      },
    });
    const { api } = apiWith(() => new Response(body, { status: 200 }));
    expect((await failure(api.board('t'))).code).toBe('sin_conexion');
  });

  test('una falla del propio tablero no muestra detalles internos', () => {
    const message = errorText(new TypeError('x is undefined'));
    expect(message).toContain('Actualiza la página');
    expect(message).not.toContain('undefined');
  });
});

describe('stream', () => {
  class FakeSource extends EventTarget {
    static last: FakeSource;
    readonly url: string;
    closed = false;
    constructor(url: string) {
      super();
      this.url = url;
      FakeSource.last = this;
    }
    close() {
      this.closed = true;
    }
  }

  function open() {
    const seen: string[] = [];
    const received: Board[] = [];
    const close = openStream(
      'turno/1',
      {
        onBoard: (item) => received.push(item),
        onEnd: () => seen.push('fin'),
        onLost: () => seen.push('corte'),
      },
      FakeSource as unknown as typeof EventSource,
    );
    return { source: FakeSource.last, seen, received, close };
  }

  test('entrega cada tablero', () => {
    const { source, received } = open();
    expect(source.url).toBe('/api/turnos/turno%2F1/stream');
    source.dispatchEvent(
      new MessageEvent('tablero', { data: JSON.stringify(board({ version: 9 })) }),
    );
    expect(received.map((item) => item.version)).toEqual([9]);
  });

  test.each([
    ['fin', 'fin'],
    ['error', 'corte'],
  ])('ante «%s» cierra para que el navegador no reconecte por su cuenta', (event, expected) => {
    const { source, seen } = open();
    source.dispatchEvent(new Event(event));
    expect(seen).toEqual([expected]);
    expect(source.closed).toBe(true);
  });

  test('quien lo abre puede cerrarlo', () => {
    const { source, close } = open();
    close();
    expect(source.closed).toBe(true);
  });
});
