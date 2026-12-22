import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board } from '../../../src/contract.ts';
import { ApiError, type StreamHandlers } from '../../../web/src/lib/api.ts';
import { turnMemory } from '../../../web/src/previous/lib/preferences.ts';
import { createSession, type SessionState } from '../../../web/src/previous/lib/session.ts';
import { alert, board } from '../sample.ts';
import { memoryStorage } from '../storage.ts';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

const offline = () => Promise.reject(new ApiError('sin_conexion', 'No hay conexión.'));
const missing = () => Promise.reject(new ApiError('turno_no_encontrado', 'No existe.'));

function setup(remembered: string | null = 'turno-1') {
  const memory = turnMemory(memoryStorage(), memoryStorage());
  if (remembered) memory.write(remembered);
  const streams: Array<StreamHandlers & { turnId: string; open: boolean }> = [];
  const api = {
    board: vi.fn(async (_id: string): Promise<Board> => board()),
    createTurn: vi.fn(async (): Promise<Board> => board()),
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
  const stream = () => {
    const last = streams.at(-1);
    if (!last) throw new Error('No se abrió el stream');
    return last;
  };
  const wait = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds);
  return { session, api, memory, streams, stream, ready, wait };
}

describe('al partir', () => {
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
    const { session, api, stream, ready, wait } = setup();
    session.start();
    await wait(0);
    api.board.mockImplementation(offline);
    stream().onLost();
    await wait(60_000);
    expect(ready().sinConexionDesde).not.toBeNull();

    const next = board();
    next.turno = { ...next.turno, turno_id: 'turno-2' };
    api.createTurn.mockResolvedValue(next);
    await session.create({ datos: 'oficial' });
    expect(ready().sinConexionDesde).toBeNull();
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
    const { api, streams, stream, ready, wait } = await connected();
    api.board.mockImplementation(offline);
    const lastMessage = Date.now();
    await wait(5_000);
    stream().onLost();
    expect(ready()).toMatchObject({ sinConexionDesde: lastMessage, board: { version: 2 } });
    await wait(7_000);
    expect(ready().sinConexionDesde).toBe(lastMessage);

    api.board.mockResolvedValue(board({ version: 3 }));
    await wait(15_000);
    expect(ready().board.version).toBe(3);
    stream().onBoard(board({ version: 4 }));
    expect(ready()).toMatchObject({ sinConexionDesde: null, board: { version: 4 } });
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
    const { api, stream, ready, wait } = await connected();
    api.board.mockResolvedValue(board({ version: 7 }));
    stream().onLost();
    await wait(1_000);
    expect(ready().board.version).toBe(7);
    expect(ready().sinConexionDesde).toBe(Date.now());
  });

  test('un silencio largo no se da por bueno: vuelve a preguntar', async () => {
    const { api, ready, wait } = await connected();
    api.board.mockImplementation(offline);
    const lastMessage = Date.now();
    await wait(19_999);
    expect(ready().sinConexionDesde).toBeNull();
    await wait(1);
    expect(ready().sinConexionDesde).toBe(lastMessage);
  });

  test('cada mensaje renueva el plazo del silencio', async () => {
    const { api, stream, wait } = await connected();
    api.board.mockClear();
    await wait(15_000);
    stream().onBoard(board({ version: 3 }));
    await wait(15_000);
    expect(api.board).not.toHaveBeenCalled();
    await wait(5_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('un stream que se abre y nunca habla tampoco se da por bueno', async () => {
    const { session, api, wait } = setup();
    session.start();
    await wait(0);
    api.board.mockClear();
    await wait(20_000);
    expect(api.board).toHaveBeenCalledTimes(1);
  });

  test('un turno quieto con el servicio sano sigue en línea', async () => {
    const { streams, ready, wait } = await connected();
    await wait(120_000);
    expect(ready().sinConexionDesde).toBeNull();
    expect(streams.filter(({ open }) => open)).toHaveLength(1);
  });

  test('sin red avisa de inmediato, y al volver no espera la pausa', async () => {
    const { session, api, stream, ready, wait } = await connected();
    session.lose();
    expect(ready().sinConexionDesde).not.toBeNull();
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

test('avisa a la pantalla y le deja el anuncio de lo nuevo', async () => {
  const { session, stream, wait } = setup();
  const seen: SessionState[] = [];
  const leave = session.subscribe(() => seen.push(session.getState()));
  session.start();
  await wait(0);
  stream().onBoard(board({ version: 2, alertas: [alert({ mensaje: 'Nueva alerta.' })] }));
  expect(seen.at(-1)).toMatchObject({ fase: 'lista', anuncio: 'Nueva alerta.' });
  // Tras una orden, el mismo tablero llega en su respuesta y por el stream.
  stream().onBoard(board({ version: 2, alertas: [alert({ mensaje: 'Nueva alerta.' })] }));
  expect(session.getState()).toMatchObject({ anuncio: 'Nueva alerta.' });
  leave();
  const count = seen.length;
  stream().onBoard(board({ version: 3 }));
  expect(seen).toHaveLength(count);
});

test('el mismo tablero repetido para mantener la conexión no vuelve a dibujar la pantalla', async () => {
  const { session, stream, wait } = setup();
  session.start();
  await wait(0);
  const seen = vi.fn();
  session.subscribe(seen);
  for (let beat = 0; beat < 3; beat += 1) {
    await wait(15_000);
    stream().onBoard(board());
  }
  expect(seen).not.toHaveBeenCalled();
});

test('al vencer con el puntero sobre la cola, no reaparece el tablero retenido', async () => {
  const { session, stream, wait } = setup();
  session.start();
  await wait(0);
  session.hold();
  stream().onBoard(board({ version: 2 }));
  stream().onEnd();
  await wait(10_000);
  expect(session.getState()).toEqual({ fase: 'inicio', vencido: true });
});

test('al empezar otro turno con el puntero sobre la cola, se ve de inmediato', async () => {
  const { session, api, ready, wait } = setup();
  session.start();
  await wait(0);
  session.hold();
  const next = board();
  next.turno = { ...next.turno, turno_id: 'turno-2' };
  api.createTurn.mockResolvedValue(next);
  await session.create({ datos: 'oficial' });
  expect(ready().board.turno.turno_id).toBe('turno-2');
});

test('con el puntero sobre la cola, el tablero nuevo espera', async () => {
  const { session, stream, ready, wait } = setup();
  session.start();
  await wait(0);
  session.hold();
  stream().onBoard(board({ version: 2 }));
  expect(ready().board.version).toBe(1);
  await wait(1_500);
  expect(ready().board.version).toBe(2);
});
