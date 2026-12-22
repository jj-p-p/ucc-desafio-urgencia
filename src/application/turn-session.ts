import type { Board, Instant, RecordsView } from '../contract.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { type BedDesk, createBedDesk, type RoundCounter } from './bed-desk.ts';
import { type BoardContent, boardOf } from './board.ts';
import { boxUseOf } from './boxes.ts';
import { pause } from './clock.ts';
import { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { LIMITS } from './limits.ts';
import { isLive } from './live-turn.ts';
import { createPacer, type Pacer } from './pacer.ts';
import type { ApplicationDependencies, BoardListener } from './ports.ts';
import { recordsView } from './room.ts';
import { scriptFor, sourceView } from './simulated-turn.ts';
import type { TurnState } from './turn-state.ts';
import { hasPeople } from './visits.ts';

const MS_PER_MINUTE = 60_000;

/** Turno abierto: su estado, quién lo mira y lo que ocurre sin que nadie lo pida. */
export interface TurnSession {
  readonly state: TurnState;
  readonly beds: BedDesk;
  /**
   * Única forma de cambiar el turno: calcula, guarda en una transacción y recién entonces
   * reemplaza el estado y publica. Si `work` o el guardado fallan, no cambió nada.
   */
  commit<T>(work: (draft: TurnDraft) => T): T;
  board(): Board;
  /** Eventos de la jornada de ejemplo o de la simulación, en orden; vacía en los demás turnos. */
  readonly script: readonly ClinicalEvent[];
  subscribe(listener: BoardListener): () => void;
  readonly screens: number;
  /** Con el equipo suspendido no corre el reloj: lo pone al día antes de usar el turno. */
  catchUp(): void;
  /** Alguien usó el turno: el plazo para eliminarlo empieza de nuevo. */
  touch(): void;
  /** Milisegundos desde el último uso, o null si hay una pantalla conectada. */
  readonly idleMs: number | null;
  hasExpired(): boolean;
  /** Una reproducción que nadie mira no sigue sola. */
  pauseIfUnwatched(): void;
  /** Detiene reloj y rondas. No avisa a las pantallas ni guarda nada. */
  stop(): Promise<void>;
  /** Avisa a las pantallas que el turno ya no existe. */
  end(): void;
}

export interface TurnSessionOptions extends ApplicationDependencies {
  readonly state: TurnState;
  readonly rounds: RoundCounter;
}

export function openTurnSession(options: TurnSessionOptions): TurnSession {
  const { store, timers, wallClock, beds, bootId, log, rounds } = options;
  let state = options.state;
  let version = 1;
  let content: BoardContent | null = null;
  let records: RecordsView | null = null;
  let lastUsedAt = wallClock().getTime();
  /** Desde cuándo no hay pantallas, en tiempo del proceso. */
  let unwatchedSince = timers.now();
  const listeners = new Set<BoardListener>();
  const script = scriptFor(state.turn, options.officialEvents);

  const session: TurnSession = {
    get state() {
      return state;
    },
    get screens() {
      return listeners.size;
    },
    get beds() {
      return desk;
    },

    commit(work) {
      const draft = new TurnDraft({
        store,
        state,
        script,
        now: wallClock().toISOString(),
        processNow: timers.now(),
      });
      const result = store.transaction(() => {
        const value = work(draft);
        draft.saveTurn();
        return value;
      });
      if (draft.state !== state) {
        // Al empezar una reproducción sin pantallas, el plazo para que llegue una parte de cero.
        if (!state.playback && draft.state.playback) unwatchedSince = timers.now();
        state = draft.state;
        version += 1;
        content = null;
        records = null;
        beds.setBoxUse(state.turn.id, boxUseOf(state));
        pacer.sync();
        desk.sync();
        publish();
      }
      return result;
    },

    board() {
      content ??= boardOf(state, { script, timeScale: beds.timeScale });
      records ??= recordsView(state, script);
      const { id, createdAt } = state.turn;
      return {
        arranque: bootId,
        version,
        turno: {
          turno_id: id,
          ...sourceView(state.turn),
          creado_en: createdAt,
          expira_en: expiresAt(),
          codigo_llamados: '',
          registros: records,
        },
        ...content,
      };
    },

    get idleMs() {
      return listeners.size > 0 ? null : wallClock().getTime() - lastUsedAt;
    },

    catchUp: () => pacer.catchUp(),

    script,

    subscribe(listener) {
      if (listeners.size >= LIMITS.maxStreamsPerTurn) {
        throw new ApplicationError(
          'demasiadas_solicitudes',
          `Este turno ya tiene ${LIMITS.maxStreamsPerTurn} pantallas conectadas y esta no pudo sumarse. Cierra una y actualiza esta.`,
        );
      }
      listeners.add(listener);
      try {
        listener.board(session.board());
      } catch (error) {
        listeners.delete(listener);
        throw error;
      }
      return () => {
        if (!listeners.delete(listener)) return;
        unwatchedSince = timers.now();
        session.touch();
      };
    },

    touch() {
      const now = wallClock();
      lastUsedAt = now.getTime();
      if (lastUsedAt - Date.parse(state.turn.lastUsedAt) < LIMITS.lastUseSaveMs) return;
      const turn = { ...state.turn, lastUsedAt: now.toISOString() };
      try {
        store.updateTurn(turn);
        state = { ...state, turn };
      } catch (error) {
        // Anotar el uso no puede impedir que alguien vea la cola.
        log('No se pudo guardar el último uso de un turno.', { error: String(error) });
      }
    },

    hasExpired() {
      const at = expiresAt();
      return at !== null && Date.parse(at) <= wallClock().getTime();
    },

    pauseIfUnwatched() {
      const idleMs = timers.now() - unwatchedSince;
      if (!state.playback || listeners.size > 0) return;
      if (idleMs < LIMITS.playbackIdleMinutes * MS_PER_MINUTE) return;
      session.commit((draft) =>
        pause(draft, `En pausa: ${LIMITS.playbackIdleMinutes} min sin pantallas conectadas.`),
      );
    },

    stop() {
      pacer.stop();
      return desk.stop();
    },

    end() {
      for (const listener of [...listeners]) notify(() => listener.ended());
      listeners.clear();
    },
  };

  const pacer: Pacer = createPacer(session, options);
  const desk: BedDesk = createBedDesk(session, {
    ...options,
    connector: beds.open(state.turn.id, state.turn.seed),
    rounds,
  });

  beds.setBoxUse(state.turn.id, boxUseOf(state));

  function expiresAt(): Instant | null {
    if (listeners.size > 0) return null;
    const hasUnresolved = [...state.assignments.values()].some(
      ({ state: { status } }) => status !== 'assigned' && status !== 'closed',
    );
    const isNeeded = hasUnresolved || (isLive(state.turn) && hasPeople(state));
    const minutes = isNeeded ? LIMITS.turnIdleWithPendingMinutes : LIMITS.turnIdleMinutes;
    return new Date(lastUsedAt + minutes * MS_PER_MINUTE).toISOString();
  }

  function publish(): void {
    if (listeners.size === 0) return;
    const board = session.board();
    for (const listener of [...listeners]) notify(() => listener.board(board));
  }

  /** Lo publicado ya está guardado: una pantalla que falla no afecta a las demás ni a la orden. */
  function notify(send: () => void): void {
    try {
      send();
    } catch (error) {
      log('No se pudo avisar a una pantalla.', { error: String(error) });
    }
  }

  pacer.sync();
  return session;
}
