import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { ApiError, type StreamHandlers } from '../../web/src/lib/api.ts';
import { healthOf } from '../../web/src/lib/health.ts';
import { turnMemory } from '../../web/src/lib/preferences.ts';
import { createSession, type SessionState } from '../../web/src/lib/session.ts';
import { board, queueRow } from './sample.ts';
import { memoryStorage } from './storage.ts';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

const RUNNING = { ...board().reloj, estado: 'en_marcha' } as const;
const offline = () => Promise.reject(new ApiError('sin_conexion', 'No hay conexión.'));
const missing = () => Promise.reject(new ApiError('turno_no_encontrado', 'No existe.'));

function setup(remembered: string | null = 'turno-1') {
  const memory = turnMemory(memoryStorage(), memoryStorage());
  if (remembered) memory.write(remembered);
  const streams: Array<StreamHandlers & { turnId: string; open: boolean }> = [];
  const api = {
    board: vi.fn(async (_id: string): Promise<Board> => board()),
    createTurn: vi.fn(async (): Promise<Board> => board()),
    controlClock: vi.fn(async (): Promise<Board> => board({ reloj: RUNNING, version: 99 })),
  };
  const session = createSession({
    api,
    memory,
    openStream(turnId, handlers) {
      const stream = { ...handlers, turnId, open: true };
      streams.push(stream);
      return () => {
        stream.open = false;
      };
    },
  });
  const ready = () => {
    const state = session.getState();
    if (state.fase !== 'lista') throw new Error(`Fase ${state.fase}`);
    return state;
  };
  /** Lo que diría la pantalla ahora mismo. */
  const stale = () => healthOf(ready().board, ready().heard, Date.now()) === 'sin_datos';
  const stream = () => {
    const last = streams.at(-1);
    if (!last) throw new Error('No se abrió el stream');
    return last;
  };
  const wait = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds);
  return { session, api, memory, streams, stream, ready, stale, wait };
}

describe('al partir', () => {
  test('un turno simulado se pone en marcha solo; la jornada de ejemplo espera', async () => {
    const { session, api, ready } = setup(null);
    await session.create({ datos: 'oficial' });
    expect(api.controlClock).not.toHaveBeenCalled();
    await session.create({ datos: 'simulada', decide: 'persona' });
    expect(api.controlClock).toHaveBeenCalledExactlyOnceWith('turno-1', {
      accion: 'reproducir',
      velocidad: board().reloj.velocidad,
    });
    expect(ready().board.reloj.estado).toBe('en_marcha');
  });

  test('si no se pudo poner en marcha, el turno queda igual, en pausa', async () => {
    const { session, api, ready } = setup(null);
    api.controlClock.mockImplementation(offline);
    await session.create({ datos: 'simulada', decide: 'persona' });
    expect(ready().board.reloj.estado).toBe('en_pausa');
  });

  test('sin turno recordado ofrece empezar uno', () => {
    const { session, api } = setup(null);
    session.start();
    expect(session.getState()).toEqual({ fase: 'inicio', vencido: false });
    expect(api.board).not.toHaveBeenCalled();
  });

  test('vuelve al turno recordado y queda escuchando', async () => {
    const { session, stream, ready, wait } = setup();
    session.start();
    expect(session.getState()).toEqual({ fase: 'cargando' });
    await wait(0);
    expect(ready().board.version).toBe(1);
    expect(stream()).toMatchObject({ turnId: 'turno-1', open: true });
  });

  test('si el turno recordado venció, lo dice y lo olvida', async () => {
    const { session, api, memory, wait } = setup();
    api.board.mockImplementation(missing);
    session.start();
    await wait(0);
    expect(session.getState()).toEqual({ fase: 'inicio', vencido: true });
    expect(memory.read()).toBeNull();
  });

  test('sin servicio muestra la falla y sigue intentando sola', async () => {
    const { session, api, memory, ready, wait } = setup();
    api.board.mockImplementationOnce(offline).mockImplementationOnce(offline);
    session.start();
    await wait(0);
    expect(session.getState()).toEqual({ fase: 'fallida', mensaje: 'No hay conexión.' });
    expect(memory.read()).toBe('turno-1');
    await wait(3_000);
    expect(ready().board.version).toBe(1);
  });
});

describe('turno nuevo', () => {
  test('queda recordado y reemplaza al anterior, aunque su versión sea menor', async () => {
    const { session, api, memory, streams, ready, wait } = setup();
    api.board.mockResolvedValue(board({ version: 500 }));
    session.start();
    await wait(0);
    const next = board({ version: 1 });
    next.turno = { ...next.turno, turno_id: 'turno-2' };
    api.createTurn.mockResolvedValue(next);
    await session.create({ datos: 'oficial' });
    expect(ready().board.turno.turno_id).toBe('turno-2');
    expect(memory.read()).toBe('turno-2');
    expect(streams.map(({ turnId, open }) => [turnId, open])).toEqual([
      ['turno-1', false],
      ['turno-2', true],
    ]);
  });

  test('no arrastra el corte ni la espera del anterior', async () => {
    const { session, api, stream, ready, stale, wait } = setup();
    session.start();
    await wait(0);
    api.board.mockImplementation(offline);
    stream().onLost();
    await wait(60_000);
    expect(stale()).toBe(true);

    const next = board();
    next.turno = { ...next.turno, turno_id: 'turno-2' };
    api.createTurn.mockResolvedValue(next);
    await session.create({ datos: 'oficial' });
    expect(stale()).toBe(false);
    expect(ready().volvio).toBe(false);
    api.board.mockClear();
    stream().onLost();
    await wait(1_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('si no se puede crear, conserva el que estaba y entrega el error', async () => {
    const { session, api, stream, ready, wait } = setup();
    session.start();
    await wait(0);
    api.createTurn.mockRejectedValue(new ApiError('sin_capacidad', 'No hay cupo.', 60));
    await expect(session.create({ datos: 'oficial' })).rejects.toThrow('No hay cupo.');
    expect(ready().board.turno.turno_id).toBe('turno-1');
    expect(stream().open).toBe(true);
  });
});

describe('versiones', () => {
  async function showing(version: number) {
    const context = setup();
    context.api.board.mockResolvedValue(board({ version }));
    context.session.start();
    await context.wait(0);
    return context;
  }

  test('descarta un tablero más viejo del mismo arranque', async () => {
    const { stream, ready } = await showing(500);
    stream().onBoard(board({ version: 499 }));
    expect(ready().board.version).toBe(500);
    stream().onBoard(board({ version: 501 }));
    expect(ready().board.version).toBe(501);
  });

  test('tras un reinicio del servicio acepta la versión 1', async () => {
    const { stream, ready } = await showing(500);
    stream().onBoard(board({ version: 1, arranque: 'arranque-2' }));
    expect(ready().board).toMatchObject({ version: 1, arranque: 'arranque-2' });
  });
});

describe('cortes', () => {
  async function connected() {
    const context = setup();
    context.session.start();
    await context.wait(0);
    context.stream().onBoard(board({ version: 2 }));
    return context;
  }

  test('conserva los datos con su antigüedad y se recupera sola', async () => {
    const { api, streams, stream, ready, stale, wait } = await connected();
    api.board.mockImplementation(offline);
    const lastMessage = Date.now();
    await wait(5_000);
    stream().onLost();
    expect(stale()).toBe(false);
    await wait(15_000);
    expect(stale()).toBe(true);
    expect(ready()).toMatchObject({ heard: { at: lastMessage }, board: { version: 2 } });

    api.board.mockResolvedValue(board({ version: 3 }));
    await wait(15_000);
    expect(ready().board.version).toBe(3);
    stream().onBoard(board({ version: 4 }));
    expect(stale()).toBe(false);
    expect(ready()).toMatchObject({ volvio: true, board: { version: 4 } });
    expect(streams.filter(({ open }) => open)).toHaveLength(1);
  });

  test('espacia los intentos mientras dura la caída', async () => {
    const { api, stream, wait } = await connected();
    api.board.mockClear();
    api.board.mockImplementation(offline);
    stream().onLost();
    await wait(1_000);
    expect(api.board).toHaveBeenCalledTimes(1);
    await wait(1_999);
    expect(api.board).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(api.board).toHaveBeenCalledTimes(2);
    await wait(300_000);
    expect(api.board.mock.calls.length).toBeLessThan(25);
    expect(api.board.mock.calls.length).toBeGreaterThan(15);
  });

  test('una vez recuperada, ante otro corte vuelve a intentar pronto', async () => {
    const { api, stream, wait } = await connected();
    api.board.mockImplementation(offline);
    stream().onLost();
    await wait(60_000);
    api.board.mockResolvedValue(board({ version: 3 }));
    await wait(15_000);
    stream().onBoard(board({ version: 4 }));
    api.board.mockClear();
    stream().onLost();
    await wait(1_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('respeta la espera que pide el servicio', async () => {
    const { api, stream, wait } = await connected();
    api.board.mockClear();
    api.board.mockRejectedValue(new ApiError('demasiadas_solicitudes', 'Demasiadas.', 60));
    stream().onLost();
    await wait(1_000);
    await wait(59_999);
    expect(api.board).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(api.board).toHaveBeenCalledTimes(2);
  });

  test('si el stream se niega pero el tablero responde, los datos se actualizan igual', async () => {
    const { api, stream, ready, stale, wait } = await connected();
    api.board.mockResolvedValue(board({ version: 7 }));
    stream().onLost();
    await wait(1_000);
    expect(ready().board.version).toBe(7);
    expect(stale()).toBe(false);
    expect(ready().volvio).toBe(false);
  });

  test('un silencio largo no se da por bueno: pregunta antes de decir que no sabe', async () => {
    const { api, stale, wait } = await connected();
    api.board.mockClear();
    api.board.mockImplementation(offline);
    await wait(17_999);
    expect(api.board).not.toHaveBeenCalled();
    await wait(1);
    expect(api.board).toHaveBeenCalledTimes(1);
    await wait(1_999);
    expect(stale()).toBe(false);
    await wait(1);
    expect(stale()).toBe(true);
  });

  test('cada mensaje renueva el plazo del silencio', async () => {
    const { api, stream, wait } = await connected();
    api.board.mockClear();
    await wait(15_000);
    stream().onBoard(board({ version: 3 }));
    await wait(15_000);
    expect(api.board).not.toHaveBeenCalled();
    await wait(3_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('un stream que se abre y nunca habla tampoco se da por bueno', async () => {
    const { session, api, wait } = setup();
    session.start();
    await wait(0);
    api.board.mockClear();
    await wait(18_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('un turno quieto con el servicio sano sigue en línea', async () => {
    const { streams, ready, stale, wait } = await connected();
    for (let second = 0; second < 120; second += 1) {
      await wait(1_000);
      expect(stale()).toBe(false);
    }
    expect(ready().volvio).toBe(false);
    expect(streams.filter(({ open }) => open)).toHaveLength(1);
  });

  test('sin red deja de escuchar, y al volver no espera la pausa', async () => {
    const { session, api, stream, ready, wait } = await connected();
    session.lose();
    expect(stream().open).toBe(false);
    api.board.mockResolvedValue(board({ version: 9 }));
    session.retry();
    await wait(0);
    expect(ready().board.version).toBe(9);
  });

  test('intentar a mano reemplaza al intento programado: no hay dos a la vez', async () => {
    const { session, api, stream, wait } = await connected();
    api.board.mockClear();
    api.board.mockReturnValue(new Promise(() => {}));
    stream().onLost();
    session.retry();
    await wait(60_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('sin turno abierto, los avisos de red no hacen nada', async () => {
    const { session, api, wait } = setup(null);
    session.start();
    session.lose();
    session.retry();
    await wait(60_000);
    expect(api.board).not.toHaveBeenCalled();
  });

  test.each(['fin del stream', 'turno ausente al reconectar'])(
    'el turno vence por %s: lo dice y no reconecta',
    async (cause) => {
      const { session, api, memory, stream, wait } = await connected();
      if (cause === 'fin del stream') stream().onEnd();
      else {
        api.board.mockImplementation(missing);
        stream().onLost();
        await wait(1_000);
      }
      expect(session.getState()).toEqual({ fase: 'inicio', vencido: true });
      expect(memory.read()).toBeNull();
      api.board.mockClear();
      await wait(120_000);
      expect(api.board).not.toHaveBeenCalled();
    },
  );

  test('una respuesta tardía del turno anterior no pisa al nuevo', async () => {
    const { session, api, ready, wait } = await connected();
    let answer: (value: Board) => void = () => {};
    api.board.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    session.retry();
    const next = board();
    next.turno = { ...next.turno, turno_id: 'turno-2' };
    api.createTurn.mockResolvedValue(next);
    await session.create({ datos: 'oficial' });
    answer(board({ version: 99 }));
    await wait(0);
    expect(ready().board.turno.turno_id).toBe('turno-2');
  });

  test('que el turno anterior haya vencido no saca del nuevo', async () => {
    const { session, api, ready, wait } = await connected();
    let refuse: (error: Error) => void = () => {};
    api.board.mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    session.retry();
    const next = board();
    next.turno = { ...next.turno, turno_id: 'turno-2' };
    api.createTurn.mockResolvedValue(next);
    await session.create({ datos: 'oficial' });
    refuse(new ApiError('turno_no_encontrado', 'No existe.'));
    await wait(0);
    expect(ready().board.turno.turno_id).toBe('turno-2');
  });
});

describe('lo nuevo', () => {
  const c1 = (patient: string) =>
    queueRow({ paciente_id: patient, categoria_triage: 1, categoria_efectiva: 1, espera_min: 0 });

  async function showing(part: Partial<Board> = {}) {
    const context = setup();
    context.api.board.mockResolvedValue(board(part));
    context.session.start();
    await context.wait(0);
    return context;
  }

  test('al abrir, lo que ya estaba no es nuevo ni se anuncia', async () => {
    const { ready } = await showing({ cola: [c1('PAC-1')] });
    expect([...ready().seen.values()]).toEqual([null]);
    expect(ready().anuncio).toBe('');
  });

  test('avisa a la pantalla y le deja el anuncio de lo nuevo, una vez', async () => {
    const { session, stream, wait } = await showing({ cola: [c1('PAC-1')] });
    const shown: SessionState[] = [];
    const leave = session.subscribe(() => shown.push(session.getState()));
    await wait(5_000);
    const next = { version: 2, cola: [c1('PAC-1'), c1('PAC-2')] };
    stream().onBoard(board(next));
    expect(shown.at(-1)).toMatchObject({
      fase: 'lista',
      anuncio: expect.stringContaining('PAC-2'),
    });
    expect(shown.at(-1)).not.toMatchObject({ anuncio: expect.stringContaining('PAC-1') });
    // Tras una orden, el mismo tablero llega en su respuesta y por el stream.
    stream().onBoard(board(next));
    expect(session.getState()).toMatchObject({ anuncio: expect.stringContaining('PAC-2') });
    stream().onBoard(board({ ...next, version: 3 }));
    expect(session.getState()).toMatchObject({ anuncio: '' });
    leave();
    const count = shown.length;
    stream().onBoard(board({ version: 4 }));
    expect(shown).toHaveLength(count);
  });

  test('lo que cambió durante un corte sí es nuevo al volver', async () => {
    const { ready, stream, wait } = await showing();
    await wait(60_000);
    stream().onBoard(board({ version: 2, cola: [c1('PAC-9')] }));
    expect(ready().anuncio).toContain('PAC-9');
    expect([...ready().seen.values()]).toEqual([Date.now()]);
  });

  test('lo que hizo esta pantalla no vuelve a avisar en ella', async () => {
    const { session, ready, stream } = await showing();
    session.knows(['c1:PAC-1:2026-12-16T06:24']);
    stream().onBoard(board({ version: 2, cola: [c1('PAC-1')] }));
    expect([...ready().seen]).toEqual([['c1:PAC-1:2026-12-16T06:24', null]]);
    expect(ready().anuncio).toBe('');
  });

  test('tras volver la conexión pregunta qué pasó, hasta que alguien responde', async () => {
    const { session, api, ready, wait } = await showing();
    api.board.mockImplementation(offline);
    await wait(30_000);
    api.board.mockResolvedValue(board({ version: 2 }));
    await wait(15_000);
    expect(ready().volvio).toBe(true);
    session.settle();
    expect(ready().volvio).toBe(false);
  });
});

test('mide desde cuándo no cambia la hora del turno, aunque sigan llegando tableros', async () => {
  const { session, stream, ready, wait } = setup();
  session.start();
  await wait(0);
  const opened = Date.now();
  await wait(10_000);
  stream().onBoard(board({ version: 2 }));
  expect(ready().heard).toEqual({ at: Date.now(), hourSince: opened });
  const { reloj } = board();
  stream().onBoard(board({ version: 3, reloj: { ...reloj, hora: '2026-12-16T07:06' } }));
  expect(ready().heard).toEqual({ at: Date.now(), hourSince: Date.now() });
});

test('un tablero repetido para mantener la conexión solo renueva cuándo se supo', async () => {
  const { session, stream, ready, wait } = setup();
  session.start();
  await wait(0);
  const { board: shown, seen } = ready();
  await wait(15_000);
  stream().onBoard(board());
  expect(ready().board).toBe(shown);
  expect(ready().seen).toBe(seen);
  expect(ready().heard.at).toBe(Date.now());
});
