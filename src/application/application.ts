import type { BatchReceipt, Board, ClockSpeed, EventReceipt, LogResponse } from '../contract.ts';
import { parser } from '../domain/parse.ts';
import type { Minute } from '../domain/types.ts';
import { advanceClock } from './advance.ts';
import { UNKNOWN_RECORD_TEXT } from './annulment-texts.ts';
import { annul } from './annulments.ts';
import { nothingToReviewText } from './assignment-texts.ts';
import { abandonRound, releaseByHand } from './assignments.ts';
import { receiveLines } from './batch.ts';
import type { RoundCounter } from './bed-desk.ts';
import { queueRows, simulatorView } from './board.ts';
import { catchUp } from './catch-up.ts';
import { clarify } from './clarifications.ts';
import { pause, play } from './clock.ts';
import { ApplicationError, CLOSING_TEXT, TOO_MANY_SCREENS_TEXT } from './errors.ts';
import { extendByHand } from './extensions.ts';
import { refuseExternal } from './external-events.ts';
import { handoverOf } from './handover.ts';
import { receiveEvent } from './intake.ts';
import { LIMITS } from './limits.ts';
import { isLive, requireFreeClock } from './live-turn.ts';
import { metricsOf } from './metrics.ts';
import { unknownPersonText } from './order-texts.ts';
import type { OrderRequest } from './orders.ts';
import type {
  Application,
  ApplicationDependencies,
  LogRecord,
  OrderResult,
  TurnRecord,
} from './ports.ts';
import {
  invalid,
  readClockCommand,
  readEvent,
  readNewTurn,
  readSimulatorCommand,
  readTime,
} from './requests.ts';
import { refuseWithoutRoom } from './room.ts';
import { type Decider, deciderOf, HANDOVER_MINUTES, isSimulated } from './simulated-turn.ts';
import { endCare, registerArrival, registerTriage, startCare } from './steps.ts';
import { timeText } from './texts.ts';
import { openTurnSession, type TurnSession } from './turn-session.ts';
import {
  endedAt,
  endOf,
  isRunning,
  loadTurnState,
  newTurnState,
  type TurnState,
} from './turn-state.ts';
import { backwardsText, beyondEndText, endedClockText } from './turn-texts.ts';
import { undoableEvents } from './undoable.ts';
import { assignmentView, episodeView, logEntryView } from './views.ts';

/** Cada cuánto se revisa qué turnos vencieron y qué reproducciones nadie mira. */
const SWEEP_MS = 60_000;
/** Ritmo que se propone al abrir la jornada de ejemplo: las 12 horas pasan en unos 2 minutos. */
const OFFICIAL_SPEED = 5;
/** En un turno simulado alguien decide mientras avanza: necesita tiempo para mirar. */
/** A 1 min por segundo llega gente más rápido de lo que alguien alcanza a pasar. */
const SIMULATED_SPEED: Readonly<Record<Decider, ClockSpeed>> = { persona: 0.5, simulacion: 1 };

/** Abre los turnos guardados y retoma lo que quedó a medias. */
export function createApplication(dependencies: ApplicationDependencies): Application {
  const { store, timers, wallClock, beds, officialEvents, log } = dependencies;
  const turns = new Map<string, TurnSession>();
  const rounds: RoundCounter = { active: 0 };
  const batches = new Set<Promise<BatchReceipt>>();
  let isClosing = false;

  for (const record of store.turns()) recoverTurn(record);
  for (const turn of turns.values()) turn.beds.resume();
  let cancelSweep = timers.after(SWEEP_MS, sweep);

  // -------------------------------------------------------------- Vida de los turnos

  function openSession(state: TurnState): TurnSession {
    const session = openTurnSession({ ...dependencies, state, rounds });
    turns.set(state.turn.id, session);
    return session;
  }

  function recoverTurn(record: TurnRecord): void {
    beds.open(record.id, record.seed);
    beds.setDown(record.id, record.bedSystemDown);
    const turn = openSession(loadTurnState(store, record));
    turn.commit((draft) => {
      // El tiempo con el servicio detenido no cuenta como falta de uso.
      draft.updateTurn({ lastUsedAt: draft.now });
      for (const { key, state } of draft.state.assignments.values()) {
        if (state.status === 'requesting') abandonRound(draft, key);
      }
      if (isRunning(draft.state)) catchUp(draft);
    });
  }

  function discard(turnId: string, turn: TurnSession): void {
    store.deleteTurn(turnId);
    turns.delete(turnId);
    void turn.stop();
    // Ya no existe: las pantallas deben saberlo aunque el sistema de camas falle al cerrar.
    turn.end();
    beds.close(turnId);
  }

  /**
   * El plazo largo vale mientras sobren cupos: si no, bastaría con dejar turnos abiertos para que
   * nadie más pueda entrar. Sale el que lleva más tiempo sin uso, si ya pasó el plazo corto.
   */
  function giveWay(): void {
    const [oldest] = [...turns]
      .flatMap(([turnId, turn]) => ({ turnId, turn, idleMs: turn.idleMs ?? 0 }))
      .filter(({ idleMs }) => idleMs >= LIMITS.turnIdleMinutes * 60_000)
      .sort((a, b) => b.idleMs - a.idleMs);
    if (oldest) discard(oldest.turnId, oldest.turn);
  }

  function sweep(): void {
    for (const [turnId, turn] of turns) {
      try {
        if (turn.hasExpired()) discard(turnId, turn);
        else turn.pauseIfUnwatched();
      } catch (error) {
        log('No se pudo revisar un turno sin uso.', { error: String(error) });
      }
    }
    cancelSweep = timers.after(SWEEP_MS, sweep);
  }

  function find(turnId: string): TurnSession {
    if (isClosing) {
      throw new ApplicationError('sin_capacidad', CLOSING_TEXT);
    }
    const turn = turns.get(turnId);
    if (!turn) throw new ApplicationError('turno_no_encontrado', 'El turno no existe o venció.');
    turn.catchUp();
    return turn;
  }

  /** Solo una solicitud válida cuenta como uso: si `work` falla, el plazo no cambia. */
  function use<T>(turnId: string, work: (turn: TurnSession) => T): T {
    const turn = find(turnId);
    const result = work(turn);
    turn.touch();
    return result;
  }

  /** El tablero va después de anotar el uso, para que su vencimiento ya lo considere. */
  function boardAfter(turnId: string, work: (turn: TurnSession) => void): Board {
    use(turnId, work);
    return find(turnId).board();
  }

  function order(run: (request: OrderRequest) => OrderResult) {
    return (turnId: string, patientId: string, command: unknown) =>
      use(turnId, (turn) => run({ turn, patientId, command, newEventId: dependencies.newEventId }));
  }

  function logPage(
    turnId: string,
    from: number,
    limit: number,
    read: (count: number) => LogRecord[],
  ): LogResponse {
    return use(turnId, () => {
      if (!Number.isSafeInteger(from) || from < 0) {
        throw invalid('desde: debe ser un número entero desde 0');
      }
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIMITS.maxLogPage) {
        throw invalid(`limite: debe ser un número entero de 1 a ${LIMITS.maxLogPage}`);
      }
      // Una de más, solo para saber si queda otra página.
      const entries = read(limit + 1);
      const page = entries.slice(0, limit);
      return {
        entradas: page.map(logEntryView),
        siguiente: entries.length > limit ? (page.at(-1)?.sequence ?? null) : null,
      };
    });
  }

  // -------------------------------------------------------------- Casos de uso

  return {
    createTurn(request) {
      if (isClosing) throw new ApplicationError('sin_capacidad', CLOSING_TEXT);
      const { source, startsAt, seed } = readNewTurn(request, officialEvents);
      if (turns.size >= LIMITS.maxTurns) giveWay();
      if (turns.size >= LIMITS.maxTurns) {
        throw new ApplicationError(
          'sin_capacidad',
          'Hay demasiados turnos abiertos. Intenta en unos minutos.',
        );
      }
      const now = wallClock().toISOString();
      const decider = deciderOf({ source });
      const isReal = source === 'vacio' || source === 'en_vivo';
      const record: TurnRecord = {
        id: dependencies.newTurnId(),
        source,
        createdAt: now,
        lastUsedAt: now,
        startsAt,
        clock: startsAt,
        speed: decider ? SIMULATED_SPEED[decider] : isReal ? 'real' : OFFICIAL_SPEED,
        realTime: isReal ? { since: now, clock: startsAt } : null,
        scriptPosition: 0,
        seed: seed ?? dependencies.newSeed(),
        bedSystemDown: false,
      };
      beds.open(record.id, record.seed);
      try {
        store.insertTurn(record);
      } catch (error) {
        beds.close(record.id);
        throw error;
      }
      const turn = openSession(newTurnState(record));
      if (isSimulated(record)) {
        try {
          turn.commit((draft) => advanceClock(draft, startsAt + HANDOVER_MINUTES));
        } catch (error) {
          discard(record.id, turn);
          throw error;
        }
      }
      return turn.board();
    },

    removeTurn(turnId) {
      discard(turnId, find(turnId));
    },

    board: (turnId) => boardAfter(turnId, () => {}),

    queue: (turnId, cutoff) =>
      use(turnId, ({ state }) => {
        const at = cutoff === undefined ? state.turn.clock : readTime(cutoff, 'corte');
        return { corte: parser.formatTime(at), cola: queueRows(state, at) };
      }),

    receive: (turnId, event) =>
      use(turnId, (turn) => {
        const parsed = readEvent(event);
        const receipt = turn.commit((draft) => {
          const refusal = refuseExternal(draft, parsed);
          if (refusal !== null) return refusal;
          const noRoom = refuseWithoutRoom(draft, parsed);
          if (noRoom !== null) throw new ApplicationError('limite_del_turno', noRoom);
          return receiveEvent(draft, parsed);
        });
        if (typeof receipt === 'string') throw new ApplicationError('solicitud_invalida', receipt);
        return markSimulated(turn, receipt);
      }),

    async receiveBatch(turnId, text) {
      const turn = find(turnId);
      const batch = receiveLines(turn, text, {
        now: () => timers.now(),
        async yieldControl() {
          await new Promise<void>((resolve) => timers.after(0, resolve));
          if (isClosing) return CLOSING_TEXT;
          // Mientras tanto, alguien pudo eliminar el turno.
          find(turnId);
          return null;
        },
      });
      batches.add(batch);
      try {
        const receipt = await batch;
        turns.get(turnId)?.touch();
        return markSimulated(turn, receipt);
      } finally {
        batches.delete(batch);
      }
    },

    patient: (turnId, patientId) =>
      use(turnId, ({ state }) => {
        const history = store.patientLog(turnId, patientId);
        if (history.length === 0) {
          throw new ApplicationError('paciente_no_encontrado', unknownPersonText(patientId));
        }
        const episodes = state.projection.episodes.get(patientId) ?? [];
        return {
          paciente_id: patientId,
          episodios: episodes.map((episode) => episodeView(state, episode)),
          asignaciones: [...state.assignments.values()]
            .filter((record) => record.patientId === patientId)
            .map((record) => assignmentView(state, record)),
          historial: history.map(logEntryView),
          evento_anulable: undoableEvents(state.projection).get(patientId) ?? null,
        };
      }),

    registerArrival: order(registerArrival),
    registerTriage: order(registerTriage),
    startCare: order(startCare),
    endCare: order(endCare),
    clarify: order(clarify),
    annul: (turnId, eventId, command) => use(turnId, (turn) => annul(turn, eventId, command)),

    requestBox: (turnId, patientId) => use(turnId, (turn) => turn.beds.request(patientId)),

    confirmRelease: (turnId, key) =>
      use(turnId, (turn) => {
        const request = turn.state.assignments.get(key);
        if (!request) throw new ApplicationError('no_encontrado', UNKNOWN_RECORD_TEXT);
        if (!turn.commit((draft) => releaseByHand(draft, key))) {
          throw new ApplicationError('estado_no_permite', nothingToReviewText(request.patientId));
        }
        return viewOf(turn, key);
      }),

    log: (turnId, after, limit) =>
      logPage(turnId, after, limit, (count) => store.log(turnId, after, count)),

    newestLog: (turnId, before, limit) =>
      logPage(turnId, before ?? 0, limit, (count) =>
        store.newestLog(turnId, before ?? Number.MAX_SAFE_INTEGER, count),
      ),

    metrics: (turnId) => use(turnId, ({ state }) => metricsOf(state)),

    handover: (turnId, since) => use(turnId, ({ state }) => handoverOf(state, since)),

    controlClock: (turnId, command) =>
      boardAfter(turnId, (turn) => {
        const parsed = readClockCommand(command);
        const { turn: record } = turn.state;
        requireFreeClock(record, parsed.action === 'play' ? parsed.speed : null);
        if (parsed.action === 'pause') {
          if (isRunning(turn.state)) {
            turn.commit((draft) => pause(draft, 'Reloj en pausa.'));
          }
        } else if (parsed.action === 'play') {
          const end = endedAt(turn.state);
          if (end !== null) throw new ApplicationError('estado_no_permite', endedClockText(end));
          // Ya va a la hora real: volver a contar desde ahora lo atrasaría unos segundos.
          if (isLive(record)) return;
          turn.commit((draft) => play(draft, parsed.speed));
        } else {
          checkTarget(turn.state, parsed.until);
          turn.commit((draft) => advanceClock(draft, parsed.until));
        }
      }),

    extend(turnId, order) {
      let isNew = false;
      const board = boardAfter(turnId, (turn) => {
        isNew = extendByHand(turn, order);
      });
      return { isNew, board };
    },

    controlSimulator: (turnId, command) =>
      use(turnId, (turn) => {
        const { caido } = readSimulatorCommand(command);
        if (caido !== turn.state.turn.bedSystemDown) {
          turn.commit((draft) => {
            draft.updateTurn({ bedSystemDown: caido });
            draft.log({
              type: 'simulador',
              from: caido ? 'disponible' : 'caido',
              to: caido ? 'caido' : 'disponible',
              detail: caido
                ? 'Se simula una caída del sistema de camas.'
                : 'Termina la caída simulada del sistema de camas.',
            });
          });
          beds.setDown(turnId, caido);
        }
        return simulatorView(turn.state, beds.timeScale);
      }),

    subscribe: (turnId, listener) =>
      use(turnId, (turn) => {
        let screens = 0;
        for (const session of turns.values()) screens += session.screens;
        if (screens >= LIMITS.maxStreams) {
          throw new ApplicationError('sin_capacidad', TOO_MANY_SCREENS_TEXT);
        }
        return turn.subscribe(listener);
      }),

    activeTurns: () => turns.size,

    async close() {
      isClosing = true;
      cancelSweep();
      await Promise.all([...turns.values()].map((turn) => turn.stop()));
      await Promise.allSettled(batches);
    },
  };
}

/** Quien envía desde otro sistema debe saber que ese turno no es real. No se guarda. */
function markSimulated<T extends EventReceipt | BatchReceipt>({ state }: TurnSession, reply: T): T {
  return isSimulated(state.turn) ? { ...reply, turno_simulado: true as const } : reply;
}

function viewOf({ state }: TurnSession, key: string) {
  const record = state.assignments.get(key);
  if (!record) throw new Error('La solicitud no está guardada.');
  return assignmentView(state, record);
}

function checkTarget(state: TurnState, until: Minute): void {
  const { clock } = state.turn;
  const end = endOf(state);
  if (until > end) {
    throw new ApplicationError('solicitud_invalida', beyondEndText(end), [
      `hasta: el turno termina el ${parser.formatTime(end)}`,
    ]);
  }
  if (until < clock) {
    throw new ApplicationError('estado_no_permite', backwardsText(timeText(clock, clock)));
  }
}
