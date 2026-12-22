import type { Board, CreateTurnRequest } from '../../../src/contract.ts';
import { type Api, ApiError, errorText, type StreamHandlers } from './api.ts';
import { type Heard, STALE_MS } from './health.ts';
import { spokenNews } from './news.ts';
import { pendingOf, turnNoticesOf } from './pending.ts';
import type { TurnMemory } from './preferences.ts';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 15_000;
/** Un corte puede no avisar. Se pregunta antes de que la pantalla tenga que decir que no sabe. */
const SILENCE_MS = STALE_MS - 2_000;

export interface ReadyState {
  fase: 'lista';
  board: Board;
  heard: Heard;
  /** When this screen first saw each notice. Null for those it found when it opened. */
  seen: ReadonlyMap<string, number | null>;
  /** The connection came back after a silence: something may have happened meanwhile. */
  volvio: boolean;
  anuncio: string;
}

export type SessionState =
  /** Sin turno. `vencido` si el que se mostraba o se recordaba ya no existe. */
  | { fase: 'inicio'; vencido: boolean }
  | { fase: 'cargando' }
  /** Todavía no hay datos y el servicio no responde. Se sigue intentando. */
  | { fase: 'fallida'; mensaje: string }
  | ReadyState;

export interface SessionDependencies {
  api: Pick<Api, 'createTurn' | 'board' | 'controlClock'>;
  openStream: (turnId: string, handlers: StreamHandlers) => () => void;
  memory: TurnMemory;
}

export type Session = ReturnType<typeof createSession>;

/**
 * Tras un reinicio del servicio la versión parte de nuevo: solo se compara en el mismo arranque.
 * La misma versión también se descarta: tras una orden llega dos veces, en su respuesta y por el
 * stream, y la segunda borraría el anuncio para el lector de pantalla.
 */
function isOutdated(current: Board | null, incoming: Board): boolean {
  return (
    current !== null &&
    current.turno.turno_id === incoming.turno.turno_id &&
    current.arranque === incoming.arranque &&
    incoming.version <= current.version
  );
}

export function noticeKeys(board: Board): string[] {
  return [
    ...Object.values(pendingOf(board)).flatMap(({ avisos }) => avisos.map(({ clave }) => clave)),
    ...turnNoticesOf(board).flatMap(({ clave }) => clave ?? []),
  ];
}

/** Mantiene el tablero de un turno al día: lo abre, lo reconecta y detecta si venció. */
export function createSession({ api, openStream, memory }: SessionDependencies) {
  let state: SessionState = { fase: 'cargando' };
  let turnId: string | null = null;
  let closeStream: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  /** Cambia al cortar o cambiar de turno, para ignorar respuestas de un intento anterior. */
  let attempt = 0;
  const listeners = new Set<() => void>();

  function set(next: SessionState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function accept(board: Board) {
    const now = Date.now();
    const previous =
      state.fase === 'lista' && state.board.turno.turno_id === board.turno.turno_id ? state : null;
    if (!previous) {
      const seen = new Map(noticeKeys(board).map((key) => [key, null]));
      const heard = { at: now, hourSince: now };
      set({ fase: 'lista', board, heard, seen, volvio: false, anuncio: '' });
      return;
    }
    // The same board arrives every 15 seconds: it says nothing new, except that somebody answers.
    const outdated = isOutdated(previous.board, board);
    const fresh = outdated ? [] : noticeKeys(board).filter((key) => !previous.seen.has(key));
    const sameHour = outdated || previous.board.reloj.hora === board.reloj.hora;
    set({
      ...previous,
      board: outdated ? previous.board : board,
      heard: { at: now, hourSince: sameHour ? previous.heard.hourSince : now },
      volvio: previous.volvio || now - previous.heard.at >= STALE_MS,
      ...(!outdated && {
        seen: new Map([...previous.seen, ...fresh.map((key) => [key, now] as const)]),
        anuncio: spokenNews(board, new Set(fresh)),
      }),
    });
  }

  function disconnect() {
    attempt += 1;
    clearTimeout(timer);
    closeStream?.();
    closeStream = null;
  }

  function finish() {
    disconnect();
    memory.clear();
    turnId = null;
    set({ fase: 'inicio', vencido: true });
  }

  function connect(id: string) {
    closeStream = openStream(id, {
      onBoard(board) {
        retryMs = FIRST_RETRY_MS;
        accept(board);
        refreshIn(SILENCE_MS);
      },
      onEnd: finish,
      onLost: () => retryLater(),
    });
    refreshIn(SILENCE_MS);
  }

  function refreshIn(milliseconds: number) {
    clearTimeout(timer);
    timer = setTimeout(refresh, milliseconds);
  }

  function retryLater(minimumMs = 0) {
    disconnect();
    refreshIn(Math.max(retryMs, minimumMs));
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  }

  /** Pide el tablero y recién entonces abre el stream: así se distingue un corte de un turno vencido. */
  async function refresh() {
    if (turnId === null) return;
    const id = turnId;
    disconnect();
    const mine = attempt;
    try {
      const board = await api.board(id);
      if (mine !== attempt) return;
      accept(board);
      connect(id);
    } catch (error) {
      if (mine !== attempt) return;
      if (error instanceof ApiError && error.code === 'turno_no_encontrado') {
        finish();
        return;
      }
      if (state.fase !== 'lista') set({ fase: 'fallida', mensaje: errorText(error) });
      retryLater(error instanceof ApiError ? (error.retryAfterSeconds ?? 0) * 1_000 : 0);
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Vuelve al turno recordado o muestra el inicio. */
    start() {
      turnId = memory.read();
      if (turnId === null) set({ fase: 'inicio', vencido: false });
      else void refresh();
    },
    async create(request: CreateTurnRequest) {
      const board = await api.createTurn(request);
      disconnect();
      turnId = board.turno.turno_id;
      memory.write(turnId);
      retryMs = FIRST_RETRY_MS;
      accept(board);
      connect(turnId);
      // A simulated shift that does not move looks broken. The example day waits: it is for looking.
      if (request.datos === 'simulada') {
        const { velocidad } = board.reloj;
        // Paused, it still works, and the button to start it is there.
        await api.controlClock(turnId, { accion: 'reproducir', velocidad }).then(accept, () => {});
      }
    },
    accept,
    /** What this screen just did needs no notice on it. */
    knows(keys: readonly string[]) {
      if (state.fase !== 'lista') return;
      set({ ...state, seen: new Map([...state.seen, ...keys.map((key) => [key, null] as const)]) });
    },
    /** The question about what happened without connection was used or dismissed. */
    settle() {
      if (state.fase === 'lista' && state.volvio) set({ ...state, volvio: false });
    },
    /** Intenta ahora, sin esperar la pausa. */
    retry() {
      void refresh();
    },
    /** El navegador avisó que no hay red: el stream puede tardar minutos en notarlo. */
    lose() {
      if (turnId !== null) retryLater();
    },
  };
}
