import type { BedConnector, RoundOutcome } from '../beds/types.ts';
import type { AssignmentView, ErrorCode } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { reviewedBoxText } from './assignment-texts.ts';
import {
  abandonRound,
  assignmentFor,
  beginRound,
  finishAttempt,
  finishRound,
  isReviewed,
  keyOf,
  recordBedFailure,
  requestByHand,
  settleReservation,
  startAttempt,
} from './assignments.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { BACKGROUND, LIMITS } from './limits.ts';
import type { ApplicationDependencies, AssignmentRecord } from './ports.ts';
import type { TurnSession } from './turn-session.ts';
import { endedAt, hasEnded } from './turn-state.ts';
import { assignmentView } from './views.ts';

export interface BedDesk {
  request(patientId: string): AssignmentView;
  /** Tras cada cambio del turno: corta lo que ya no sirve y programa el segundo plano. */
  sync(): void;
  /** Al partir el servicio, retoma de inmediato lo que quedó sin resolver. */
  resume(): void;
  /** Corta todo sin guardar nada: lo que quede a medias se retoma al volver a partir. */
  stop(): Promise<void>;
}

/** Rondas en curso en todo el servicio. */
export interface RoundCounter {
  active: number;
}

interface BedDeskOptions
  extends Pick<ApplicationDependencies, 'timers' | 'wallClock' | 'log' | 'beds'> {
  readonly connector: BedConnector;
  readonly rounds: RoundCounter;
}

type ProbeResult = 'answered' | 'failed' | 'cancelled';

/**
 * Habla con el sistema de camas por un turno. Las rondas pedidas por una persona parten enseguida;
 * las demás las hace un solo proceso de fondo, por vueltas y según la cola (ADR-0003).
 */
export function createBedDesk(
  turn: TurnSession,
  { connector, rounds, timers, wallClock, beds, log }: BedDeskOptions,
): BedDesk {
  const pauseMs = BACKGROUND.probePauseMs * beds.timeScale;
  const reservationCheckMs = BACKGROUND.reservationCheckMs * beds.timeScale;
  /** Rondas en curso de este turno, por clave. */
  const live = new Map<string, AbortController>();
  /** Claves ya probadas en esta vuelta. */
  const tried = new Set<string>();
  const working = new Set<Promise<void>>();
  const stopped = new AbortController();
  let probing = false;
  let cancelTimer: (() => void) | null = null;

  // -------------------------------------------------------------- Rondas

  /** El tope que impide empezar otra ronda para esa persona, o null si cabe. */
  function reachedLimit(patientId: string): ErrorCode | null {
    const isC1 = engine.currentEpisode(turn.state.projection, patientId)?.triage?.category === 1;
    const limit = isC1 ? LIMITS.maxConcurrentRoundsForC1 : LIMITS.maxConcurrentRoundsPerTurn;
    if (live.size >= limit) return 'demasiadas_solicitudes';
    return rounds.active >= LIMITS.maxConcurrentRounds ? 'sin_capacidad' : null;
  }

  /** Guarda la solicitud y recién entonces envía. Si no se puede guardar, no se envía nada. */
  function startRound(key: string, begin: (draft: TurnDraft) => void): Promise<ProbeResult> {
    const abort = new AbortController();
    live.set(key, abort);
    rounds.active += 1;
    try {
      turn.commit(begin);
    } catch (error) {
      release(key);
      throw error;
    }
    return runRound(key, abort.signal);
  }

  function release(key: string): void {
    live.delete(key);
    rounds.active -= 1;
  }

  async function runRound(key: string, signal: AbortSignal): Promise<ProbeResult> {
    let outcome: RoundOutcome;
    try {
      const patientId = turn.state.assignments.get(key)?.patientId ?? '';
      outcome = await connector.requestBox(
        { patientId, key },
        {
          attemptStarted: (attempt) => turn.commit((draft) => startAttempt(draft, key, attempt)),
          attemptFinished: (_attempt, result, elapsedMs) =>
            turn.commit((draft) => finishAttempt(draft, key, result, elapsedMs)),
        },
        signal,
      );
    } catch (error) {
      release(key);
      return couldNotSave(error);
    }
    release(key);
    if (outcome.kind === 'cancelled') return 'cancelled';
    try {
      turn.commit((draft) => finishRound(draft, key, outcome));
    } catch (error) {
      return couldNotSave(error);
    }
    return outcome.kind === 'assigned' ? 'answered' : 'failed';
  }

  /** La solicitud queda sin nadie que la lleve y el segundo plano la retoma con la misma clave. */
  function couldNotSave(error: unknown): ProbeResult {
    if (stopped.signal.aborted) return 'cancelled';
    log('No se pudo guardar el avance de una solicitud de box.', { error: String(error) });
    return 'failed';
  }

  // -------------------------------------------------------------- Segundo plano

  function arm(ms: number): void {
    cancelTimer?.();
    cancelTimer = timers.after(ms, () => {
      cancelTimer = null;
      step();
    });
  }

  /**
   * Solicitudes que nadie está llevando, según la cola actual. Con el turno terminado no parten
   * rondas nuevas: solo queda dejar como pendiente la que se cortó a medias.
   */
  function unattended(): AssignmentRecord[] {
    const { assignments, projection, turn: record } = turn.state;
    const ended = hasEnded(record);
    const waiting = [...assignments.values()].filter(
      ({ key, state }) =>
        (state.status === 'pending' && !ended) || (state.status === 'requesting' && !live.has(key)),
    );
    if (waiting.length < 2) return waiting;
    const queue = engine.queueAt(projection, record.clock);
    const places = new Map(queue.map(({ patientId, position }) => [patientId, position]));
    // Quien no está en la cola, por aclarar, va después de todos los que sí.
    const place = ({ patientId }: AssignmentRecord) => places.get(patientId) ?? queue.length + 1;
    return waiting.sort((a, b) => place(a) - place(b));
  }

  /** Falta saber si quedó un box reservado para alguien que ya está en atención. */
  function uncheckedReservations(): AssignmentRecord[] {
    return [...turn.state.assignments.values()].filter(
      ({ state }) => state.status === 'superseded',
    );
  }

  function msUntilCheck({ lastSentInstant }: AssignmentRecord): number {
    if (lastSentInstant === null) return 0;
    const elapsed = wallClock().getTime() - Date.parse(lastSentInstant);
    return Math.min(Math.max(0, reservationCheckMs - elapsed), reservationCheckMs);
  }

  function nextInLap(): AssignmentRecord | undefined {
    const candidates = [
      ...unattended(),
      ...uncheckedReservations().filter((record) => msUntilCheck(record) === 0),
    ];
    return candidates.find(({ key }) => !tried.has(key));
  }

  function step(): void {
    if (probing || stopped.signal.aborted) return;
    let next = nextInLap();
    if (!next) {
      tried.clear();
      next = nextInLap();
    }
    if (!next) {
      sync();
    } else if (next.state.status === 'superseded') {
      probe(next.key, checkReservation(next.key));
    } else if (hasEnded(turn.state.turn)) {
      const { key } = next;
      try {
        turn.commit((draft) => abandonRound(draft, key));
      } catch (error) {
        couldNotSave(error);
        arm(pauseMs);
      }
    } else if (reachedLimit(next.patientId) === null) {
      const { key } = next;
      try {
        probe(
          key,
          startRound(key, (draft) => beginRound(draft, key)),
        );
      } catch (error) {
        couldNotSave(error);
        arm(pauseMs);
      }
    } else {
      arm(pauseMs);
    }
  }

  function probe(key: string, work: Promise<ProbeResult>): void {
    probing = true;
    track(
      work.then((result) => {
        probing = false;
        settle(key, result);
      }),
    );
  }

  async function checkReservation(key: string): Promise<ProbeResult> {
    try {
      const outcome = await connector.lookup(key, stopped.signal);
      if (stopped.signal.aborted) return 'cancelled';
      if (outcome.kind === 'unavailable') {
        turn.commit(recordBedFailure);
        return 'failed';
      }
      turn.commit((draft) => settleReservation(draft, key, outcome.box));
      return 'answered';
    } catch (error) {
      return couldNotSave(error);
    }
  }

  /** Con un éxito, la vuelta empieza de nuevo por la primera de la cola. */
  function settle(key: string, result: ProbeResult): void {
    if (stopped.signal.aborted) return;
    if (result === 'answered') {
      tried.clear();
      if (!probing) arm(0);
    } else if (result === 'failed') {
      tried.add(key);
      if (!cancelTimer && !probing) arm(pauseMs);
    }
    sync();
  }

  function sync(): void {
    if (stopped.signal.aborted) return;
    for (const [key, abort] of live) {
      if (turn.state.assignments.get(key)?.state.status !== 'requesting') abort.abort();
    }
    if (cancelTimer || probing) return;
    if (unattended().length > 0) {
      arm(pauseMs);
      return;
    }
    const checks = uncheckedReservations().map(msUntilCheck);
    if (checks.length > 0) arm(Math.min(...checks));
  }

  function track(work: Promise<void>): void {
    working.add(work);
    void work.finally(() => working.delete(work));
  }

  // -------------------------------------------------------------- Órdenes

  function request(patientId: string): AssignmentView {
    const { state } = turn;
    const episode = engine.currentEpisode(state.projection, patientId);
    if (!episode && !state.projection.events.some((event) => event.patientId === patientId)) {
      throw new ApplicationError('paciente_no_encontrado', 'No hay eventos de esa persona.');
    }
    if (episode?.stage !== 'waiting') {
      throw new ApplicationError(
        'estado_no_permite',
        `${patientId} no está en la cola: solo se pide box para quien ya tiene triage y espera atención.`,
      );
    }
    const end = endedAt(state.turn);
    if (end !== null) {
      throw new ApplicationError(
        'estado_no_permite',
        `No se pidió box para ${patientId}: el turno terminó a las ${end}. Extiende el turno y pídelo otra vez.`,
      );
    }
    const known = assignmentFor(state, episode);
    if (known?.state.status === 'closed' && isReviewed(known)) {
      throw new ApplicationError('estado_no_permite', reviewedBoxText(patientId, known.state.box));
    }
    if (known && (known.state.status === 'assigned' || live.has(known.key))) {
      return assignmentView(state, known);
    }
    const limit = reachedLimit(patientId);
    if (limit) {
      throw new ApplicationError(
        limit,
        `No se pidió box para ${patientId}: hay demasiadas solicitudes a la vez. Elige el box a mano o pídelo otra vez en unos segundos.`,
      );
    }

    const key = known?.key ?? keyOf(episode);
    const round = startRound(key, (draft) => requestByHand(draft, key, episode));
    track(round.then((result) => settle(key, result)));
    const saved = turn.state.assignments.get(key);
    if (!saved) throw new Error('La solicitud no quedó guardada.');
    return assignmentView(turn.state, saved);
  }

  return {
    request,
    sync,
    resume() {
      if (unattended().length > 0) arm(0);
    },
    async stop() {
      stopped.abort();
      cancelTimer?.();
      cancelTimer = null;
      for (const abort of live.values()) abort.abort();
      await Promise.all(working);
    },
  };
}
