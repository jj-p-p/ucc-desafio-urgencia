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
import type { TurnDraft } from './draft.ts';
import { BACKGROUND } from './limits.ts';
import type { AssignmentRecord } from './ports.ts';
import { assignmentText, attemptText } from './texts.ts';
import {
  BED_SYSTEM_DOWN,
  BED_SYSTEM_UP,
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

/** Desde cuándo está pendiente de box. Un reintento de fondo no interrumpe la espera. */
export function pendingSince(state: AssignmentState): Minute | null {
  if (state.status === 'pending') return state.since;
  return state.status === 'requesting' ? state.pendingSince : null;
}

/**
 * Solicitud abierta de esa espera. Mientras alguien espera no puede tener una terminada: agregar
 * eventos nunca deshace un inicio de atención sin dejar otra atención en su lugar.
 */
export function openAssignmentOf(
  { projection, assignments }: TurnState,
  { patientId, arrivalId }: Episode,
): AssignmentRecord | null {
  for (const record of assignments.values()) {
    if (record.patientId !== patientId || !isOpen(record)) continue;
    if (engine.episodeOf(projection, record.arrivalId)?.arrivalId === arrivalId) return record;
  }
  return null;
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

/**
 * Cierra las solicitudes de quienes ya están en atención. El inicio de una visita anterior a la
 * llegada con que se pidió el box no cuenta.
 */
export function settleCareStarts(draft: TurnDraft): void {
  for (const record of draft.state.assignments.values()) {
    if (!isOpen(record)) continue;
    const careStart = careStartFor(draft.state.projection, record.arrivalId);
    if (!careStart) continue;
    interruptAttempt(draft, record.key);
    apply(draft, record.key, { type: 'care_started', box: careStart.box }, careStart.at);
  }
}

function careStartFor(projection: Projection, arrivalId: string): Episode['careStart'] {
  const careStart = engine.episodeOf(projection, arrivalId)?.careStart;
  const arrival = projection.events.find(({ id }) => id === arrivalId);
  return careStart && arrival && careStart.at >= arrival.at ? careStart : null;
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
    detail: assignmentText(next.state, next.patientId, next.key),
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
