import type { Board, CreateTurnRequest } from '../../../../src/contract.ts';
import { type Api, ApiError, errorText, type StreamHandlers } from '../../lib/api.ts';
import { announcementText } from './alerts.ts';
import { createBoardGate } from './board-gate.ts';
import type { TurnMemory } from './preferences.ts';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 15_000;
/** Un corte puede no avisar. Tras este silencio se vuelve a pedir todo en vez de suponer. */
const SILENCE_MS = 20_000;

export type SessionState =
  /** Sin turno. `vencido` si el que se mostraba o se recordaba ya no existe. */
  | { fase: 'inicio'; vencido: boolean }
  | { fase: 'cargando' }
  /** Todavía no hay datos y el servicio no responde. Se sigue intentando. */
  | { fase: 'fallida'; mensaje: string }
  | {
      fase: 'lista';
      board: Board;
      /** Último momento en que se supo del servicio, o null si la conexión está al día. */
      sinConexionDesde: number | null;
      anuncio: string;
    };

export interface SessionDependencies {
  api: Pick<Api, 'createTurn' | 'board'>;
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

/** Mantiene el tablero de un turno al día: lo abre, lo reconecta y detecta si venció. */
export function createSession({ api, openStream, memory }: SessionDependencies) {
  let state: SessionState = { fase: 'cargando' };
  let turnId: string | null = null;
  /** El más nuevo recibido; el que se muestra puede estar retenido por el puntero. */
  let latest: Board | null = null;
  let lastHeard = 0;
  let lostSince: number | null = null;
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

  const gate = createBoardGate((board) => {
    const previous = state.fase === 'lista' ? state.board : null;
    const anuncio = announcementText(previous, board);
    set({ fase: 'lista', board, sinConexionDesde: lostSince, anuncio });
  });

  function setLost(since: number | null) {
    lostSince = since;
    if (state.fase === 'lista' && state.sinConexionDesde !== since) {
      set({ ...state, sinConexionDesde: since });
    }
  }

  function accept(board: Board) {
    lastHeard = Date.now();
    if (isOutdated(latest, board)) return;
    latest = board;
    gate.receive(board);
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
    latest = null;
    gate.reset();
    set({ fase: 'inicio', vencido: true });
  }

  function connect(id: string) {
    closeStream = openStream(id, {
      onBoard(board) {
        retryMs = FIRST_RETRY_MS;
        setLost(null);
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
    setLost(lastHeard);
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
      if (lostSince !== null) setLost(lastHeard);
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
      gate.reset();
      turnId = board.turno.turno_id;
      memory.write(turnId);
      lostSince = null;
      retryMs = FIRST_RETRY_MS;
      accept(board);
      connect(turnId);
    },
    accept,
    /** Intenta ahora, sin esperar la pausa. */
    retry() {
      void refresh();
    },
    /** El navegador avisó que no hay red: el stream puede tardar minutos en notarlo. */
    lose() {
      if (turnId !== null) retryLater();
    },
    hold: gate.hold,
  };
}
