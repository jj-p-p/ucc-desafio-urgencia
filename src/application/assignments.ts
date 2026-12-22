import type { AttemptNumber, AttemptOutcome, RoundOutcome } from '../beds/types.ts';
import type { AssignmentStatus, AttemptResult } from '../contract.ts';
import { assignmentMachine } from '../domain/assignment.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type {
  AssignmentSignal,
  AssignmentState,
  Episode,
  Minute,
  Projection,
} from '../domain/types.ts';
import { assignmentText, attemptText } from './assignment-texts.ts';
import type { TurnDraft } from './draft.ts';
import { BACKGROUND } from './limits.ts';
import type { AssignmentRecord } from './ports.ts';
import {
  BED_SYSTEM_DOWN,
  BED_SYSTEM_UP,
  endedAt,
  isBedSystemFailure,
  type TurnState,
} from './turn-state.ts';

export const STATUS_NAME: Readonly<Record<AssignmentState['status'], AssignmentStatus>> = {
  requesting: 'solicitando',
  pending: 'pendiente_de_box',
  assigned: 'asignado',
  needs_review: 'requiere_revision',
  superseded: 'reemplazada',
  orphaned: 'box_sin_uso',
  closed: 'cerrada',
};

const ATTEMPT_RESULT: Readonly<Record<AttemptOutcome['kind'], AttemptResult>> = {
  assigned: 'asignado',
  unavailable: 'no_disponible',
  timeout: 'tiempo_agotado',
  network: 'error_de_red',
  invalid_response: 'respuesta_invalida',
  refused: 'rechazado',
};

// ---------------------------------------------------------------- Consultas

/** Todavía no empieza la atención que la cierra. */
export function isOpen({ state }: AssignmentRecord): boolean {
  return (
    state.status === 'requesting' ||
    state.status === 'pending' ||
    state.status === 'assigned' ||
    state.status === 'needs_review'
  );
}

/** Alguien marcó su box como revisado: para esa espera ya no se puede pedir otro. */
export function isReviewed({ state }: AssignmentRecord): boolean {
  return state.status === 'closed' && state.usedBox !== undefined;
}

/** Desde cuándo está pendiente de box. Un reintento de fondo no interrumpe la espera. */
export function pendingSince(state: AssignmentState): Minute | null {
  if (state.status === 'pending') return state.since;
  return state.status === 'requesting' ? state.pendingSince : null;
}

/**
 * Visita que hoy corresponde a la espera con que se pidió el box. Si esa llegada quedó dentro de una
 * visita anterior que ya estaba en atención, es la siguiente: cuando se corrija el orden de los
 * eventos, la persona volverá a la cola con otra llegada, pero la espera es la misma.
 */
export function visitOf(projection: Projection, arrivalId: string): Episode | null {
  const episode = engine.episodeOf(projection, arrivalId);
  const arrival = projection.events.find(({ id }) => id === arrivalId);
  if (!episode || !arrival) return null;
  if (!episode.careStart || episode.careStart.at >= arrival.at) return episode;
  const visits = projection.episodes.get(arrival.patientId) ?? [];
  return visits.find(({ arrivedAt }) => arrivedAt >= arrival.at) ?? null;
}

/**
 * Solicitud de alguien que está en la cola. Puede estar terminada: un evento atrasado puede dejar sin
 * efecto la atención que la cerró. Sigue siendo la misma espera y se retoma con la misma clave.
 */
export function assignmentFor(
  { projection, assignments }: TurnState,
  { patientId, arrivalId }: Episode,
): AssignmentRecord | null {
  const own = [...assignments.values()].filter((record) => record.patientId === patientId);
  const isSame = (visit: Episode | null) => visit?.arrivalId === arrivalId;
  return (
    own.find((record) => isOpen(record) && isSame(visitOf(projection, record.arrivalId))) ??
    own.find((record) => isSame(engine.episodeOf(projection, record.arrivalId))) ??
    null
  );
}

/** Clave que viaja al sistema de camas. Se fija al pedir box por primera vez en esa espera. */
export function keyOf({ patientId, arrivalId, arrivedAt }: Episode): string {
  return `${parser.formatTime(arrivedAt).slice(0, 10)}:${patientId}:${arrivalId}`;
}

// ---------------------------------------------------------------- Rondas

/** Otra ronda para una solicitud que ya existe, siempre con la misma clave. */
export function beginRound(draft: TurnDraft, key: string): void {
  abandonRound(draft, key);
  apply(draft, key, { type: 'round_started' });
}

/** Una persona pide box por primera vez en esa espera, o insiste. */
export function requestByHand(draft: TurnDraft, key: string, { patientId, arrivalId }: Episode) {
  const known = draft.state.assignments.get(key);
  if (!known) {
    save(draft, undefined, {
      key,
      patientId,
      arrivalId,
      state: assignmentMachine.start(),
      rounds: 1,
      requestedAt: draft.clock,
      requestedInstant: draft.now,
      confirmedInstant: null,
      lastSentInstant: null,
    });
    return;
  }
  if (pendingSince(known.state) !== null) {
    draft.log({
      type: 'asignacion',
      patientId,
      from: 'pendiente_de_box',
      to: 'pendiente_de_box',
      detail: `Se volvió a pedir box a mano para ${patientId}.`,
    });
  }
  beginRound(draft, key);
}

/** Una ronda que nadie está llevando, por un reinicio o porque no se pudo guardar su resultado. */
export function abandonRound(draft: TurnDraft, key: string): void {
  interruptAttempt(draft, key);
  apply(draft, key, { type: 'recovered', at: draft.clock });
}

/** Se guarda antes de enviar: si el servicio se corta después, se sabe que pudo haber un box. */
export function startAttempt(draft: TurnDraft, key: string, attempt: AttemptNumber): void {
  const record = apply(draft, key, { type: 'attempt_started', attempt });
  if (!record) throw new Error('La solicitud ya no espera un intento.');
  draft.saveAttempt({
    key,
    round: record.rounds,
    attempt,
    startedAt: draft.now,
    result: null,
    elapsedMs: null,
  });
}

export function finishAttempt(
  draft: TurnDraft,
  key: string,
  outcome: AttemptOutcome,
  elapsedMs: number,
): void {
  const result = ATTEMPT_RESULT[outcome.kind];
  completeAttempt(draft, key, result, elapsedMs);
  if (result === 'asignado') recordBedSuccess(draft);
  else if (isBedSystemFailure(result)) recordBedFailure(draft);
}

export function finishRound(draft: TurnDraft, key: string, outcome: RoundOutcome): void {
  switch (outcome.kind) {
    case 'assigned':
      apply(draft, key, { type: 'box_confirmed', box: outcome.box });
      return;
    case 'refused':
      apply(draft, key, { type: 'refused' });
      return;
    case 'exhausted':
      apply(
        draft,
        key,
        onlyInvalidLately(draft.state, key)
          ? { type: 'refused' }
          : { type: 'round_exhausted', at: draft.clock },
      );
      return;
    case 'cancelled':
      return;
  }
}

/** Con la misma clave, un sistema idempotente puede repetir para siempre la misma respuesta mala. */
function onlyInvalidLately({ attempts }: TurnState, key: string): boolean {
  const rounds = [...Map.groupBy(attempts.get(key) ?? [], ({ round }) => round).values()];
  const latest = rounds.slice(-BACKGROUND.invalidRoundsToReview);
  return (
    latest.length === BACKGROUND.invalidRoundsToReview &&
    latest.flat().every(({ result }) => result === 'respuesta_invalida')
  );
}

// ---------------------------------------------------------------- Atención y box sin uso

/** Cierra las solicitudes de quienes ya están en atención. */
export function settleCareStarts(draft: TurnDraft): void {
  for (const record of draft.state.assignments.values()) {
    if (!isOpen(record)) continue;
    const careStart = careStartFor(draft, record);
    // Un inicio recién aceptado puede tener una hora a la que el reloj todavía no llega.
    if (!careStart || careStart.at > draft.clock) continue;
    interruptAttempt(draft, record.key);
    apply(draft, record.key, { type: 'care_started', box: careStart.box }, careStart.at);
  }
}

function careStartFor(
  { state: { projection }, clock }: TurnDraft,
  { patientId, arrivalId }: AssignmentRecord,
): Episode['careStart'] {
  const visit = visitOf(projection, arrivalId);
  if (visit) return visit.careStart;
  // Mientras falte el cierre de la visita anterior, su inicio de atención se rechaza. Igual dice que
  // ya la atienden: seguir pidiendo reservaría un box que nadie va a usar.
  const { events, rejections, annulled } = projection;
  const arrivedAt = events.find(({ id }) => id === arrivalId)?.at ?? Infinity;
  const later = events.filter(
    (event) =>
      event.patientId === patientId &&
      !annulled.has(event.id) &&
      event.at >= arrivedAt &&
      rejections.get(event.id) !== 'outside_window',
  );
  const triagedAt = later.find(({ kind }) => kind === 'triage')?.at ?? Infinity;
  const start = later.find((event) => event.kind === 'care_start' && event.at >= triagedAt);
  return start?.kind === 'care_start' ? { at: Math.min(start.at, clock), box: start.box } : null;
}

/**
 * Se anuló el paso a `box` de esa visita: sus solicitudes vuelven a estar abiertas. Con `isMoving`
 * pasa enseguida a otro box: la bitácora solo cuenta cómo queda al final.
 */
export function reopenRequests(
  draft: TurnDraft,
  { arrivalId }: Episode,
  box: string,
  isMoving: boolean,
): void {
  const { assignments, projection } = draft.state;
  for (const record of assignments.values()) {
    if (visitOf(projection, record.arrivalId)?.arrivalId !== arrivalId) continue;
    const state = assignmentMachine.next(record.state, {
      type: 'care_annulled',
      box,
      at: draft.clock,
    });
    if (state && isMoving) draft.saveAssignment({ ...record, state });
    else if (state) save(draft, record, { ...record, state });
  }
}

export function settleReservation(draft: TurnDraft, key: string, box: string | null): void {
  apply(draft, key, { type: 'reservation_checked', box });
  recordBedSuccess(draft);
}

/** Falso si la solicitud no tiene un box por liberar. */
export function releaseByHand(draft: TurnDraft, key: string): boolean {
  return apply(draft, key, { type: 'released_by_hand' }) !== null;
}

// ---------------------------------------------------------------- Salud del sistema de camas

export function recordBedFailure(draft: TurnDraft): void {
  const { bedSystem } = draft.state;
  const failures = bedSystem.failures + 1;
  draft.update({ bedSystem: { ...bedSystem, failures } });
  if (failures === BACKGROUND.downAfterFailures) {
    draft.log({
      type: 'asignacion',
      from: BED_SYSTEM_UP,
      to: BED_SYSTEM_DOWN,
      detail: `El sistema de camas no responde: ${failures} fallas seguidas. La cola sigue funcionando y las solicitudes se repiten.`,
    });
  }
}

function recordBedSuccess(draft: TurnDraft): void {
  if (draft.state.bedSystem.failures >= BACKGROUND.downAfterFailures) {
    draft.log({
      type: 'asignacion',
      from: BED_SYSTEM_DOWN,
      to: BED_SYSTEM_UP,
      detail: 'El sistema de camas volvió a responder.',
    });
  }
  draft.update({ bedSystem: { failures: 0, lastSuccessAt: draft.now } });
}

// ---------------------------------------------------------------- Cambios

/** Devuelve la solicitud ya cambiada, o null si la señal no corresponde a su estado. */
function apply(
  draft: TurnDraft,
  key: string,
  signal: AssignmentSignal,
  at: Minute = draft.clock,
): AssignmentRecord | null {
  const record = draft.state.assignments.get(key);
  const state = record && assignmentMachine.next(record.state, signal);
  if (!record || !state) return null;
  const next: AssignmentRecord = {
    ...record,
    state,
    rounds: record.rounds + (signal.type === 'round_started' ? 1 : 0),
    lastSentInstant: signal.type === 'attempt_started' ? draft.now : record.lastSentInstant,
    confirmedInstant: signal.type === 'box_confirmed' ? draft.now : record.confirmedInstant,
  };
  save(draft, record, next, at);
  return next;
}

/** Guarda la solicitud y anota en la bitácora solo lo que una persona vería cambiar. */
function save(
  draft: TurnDraft,
  previous: AssignmentRecord | undefined,
  next: AssignmentRecord,
  at: Minute = draft.clock,
): void {
  draft.saveAssignment(next);
  const from = previous ? visibleStatus(previous.state) : null;
  const to = visibleStatus(next.state);
  if (from === to) return;
  draft.log({
    type: 'asignacion',
    at,
    patientId: next.patientId,
    from,
    to,
    detail: assignmentText(next.state, next.patientId, endedAt(draft.state.turn)),
  });
}

/** Mientras se reintenta de fondo, la persona sigue pendiente de box. */
export function visibleStatus(state: AssignmentState): AssignmentStatus {
  return pendingSince(state) === null ? STATUS_NAME[state.status] : 'pendiente_de_box';
}

/** Una ronda cancelada termina sin avisar su último intento. */
function interruptAttempt(draft: TurnDraft, key: string): void {
  if (draft.state.attempts.get(key)?.at(-1)?.result === null) {
    completeAttempt(draft, key, 'interrumpido', null);
  }
}

function completeAttempt(
  draft: TurnDraft,
  key: string,
  result: AttemptResult,
  elapsedMs: number | null,
): void {
  const attempt = draft.state.attempts.get(key)?.at(-1);
  if (attempt?.result !== null) throw new Error('No hay un intento en curso para esa solicitud.');
  draft.saveAttempt({ ...attempt, result, elapsedMs });
  draft.log({
    type: 'intento_de_asignacion',
    patientId: draft.state.assignments.get(key)?.patientId ?? null,
    to: result,
    detail: attemptText(attempt.round, attempt.attempt, result),
  });
}
