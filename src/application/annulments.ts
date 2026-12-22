import type { AnnulmentReason, Origin, QueueRow } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Episode, Projection } from '../domain/types.ts';
import {
  alreadyAnnulledText,
  annulledText,
  annulledWorseningText,
  correctedText,
  foreignCorrectionText,
  laterRecordText,
  notFromBoardText,
  outdatedCorrectionText,
  requestedBoxText,
  UNKNOWN_RECORD_TEXT,
} from './annulment-texts.ts';
import { assignmentFor, isOpen, reopenRequests, settleCareStarts } from './assignments.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { recordFacts } from './journal.ts';
import { answer, notAllowed, type OrderRequest, receive } from './orders.ts';
import { originOf } from './origin.ts';
import type { OrderResult } from './ports.ts';
import { fieldsOf, invalid } from './requests.ts';
import { requireRoomToUndo } from './room.ts';
import type { TurnSession } from './turn-session.ts';
import { annulmentsIn, type TurnState } from './turn-state.ts';
import { undoableEvents } from './undoable.ts';
import { worseningsOf } from './worsening.ts';

const REASONS: readonly unknown[] = [
  'persona_equivocada',
  'no_entro',
  'error_de_registro',
] satisfies AnnulmentReason[];

/** Deja sin efecto el último paso de alguien. No borra nada: el evento sigue en el diario. */
export function annul(turn: TurnSession, eventId: string, command: unknown): OrderResult {
  const { motivo } = fieldsOf(command);
  if (!isReason(motivo)) throw invalid(`motivo: debe ser ${REASONS.join(', ')}`);
  const { projection, turn: record } = turn.state;
  const target = projection.events.find(({ id }) => id === eventId);
  if (!target) throw new ApplicationError('no_encontrado', UNKNOWN_RECORD_TEXT);
  const { patientId } = target;
  const visit = engine.currentEpisode(projection, patientId);
  if (projection.annulled.has(eventId)) {
    if (isStillUndone(turn.state, target)) {
      return answer({ turn, patientId }, visit?.arrivalId, false);
    }
    throw notAllowed(alreadyAnnulledText(patientId, visit, record.clock));
  }
  const origin = foreignOriginOf(turn, eventId);
  if (origin !== null) {
    throw notAllowed(notFromBoardText(patientId, origin));
  }
  const isWorsening = visit !== null && isWorseningOf(projection, visit, eventId);
  if (undoableEvents(projection).get(patientId) !== eventId && !isWorsening) {
    throw notAllowed(laterRecordText(patientId, visit, record.clock));
  }
  const request = visit && assignmentFor(turn.state, visit);
  if (target.kind === 'triage' && !isWorsening && request && isOpen(request)) {
    throw notAllowed(requestedBoxText(patientId));
  }
  turn.commit((draft) => {
    requireRoomToUndo(draft, target, null);
    withdraw(draft, target, motivo, null);
    const now = engine.currentEpisode(draft.state.projection, patientId);
    const detail = isWorsening
      ? annulledWorseningText(target, draft.clock)
      : annulledText(target, now?.stage === 'waiting', draft.clock);
    draft.log({ type: 'anulacion', patientId, detail });
    recordFacts(draft);
    settleCareStarts(draft);
  });
  return answer({ turn, patientId }, visit?.arrivalId, true);
}

/** Quién lo informó, o null si se registró en este tablero. */
function foreignOriginOf(turn: TurnSession, eventId: string): Exclude<Origin, 'tablero'> | null {
  if (turn.script.some(({ id }) => id === eventId)) return 'simulacion';
  const origin = originOf(eventId);
  return origin === 'tablero' ? null : origin;
}

/** Mientras espera se puede anular cualquier «Empeoró», aunque no sea el último. */
function isWorseningOf(projection: Projection, visit: Episode, eventId: string): boolean {
  return (
    visit.stage === 'waiting' && worseningsOf(projection, visit).some(({ id }) => id === eventId)
  );
}

function isReason(value: unknown): value is AnnulmentReason {
  return REASONS.includes(value);
}

/**
 * Anula y registra en una transacción, con la hora original: ningún tablero muestra a la persona en
 * otra etapa. Nunca registra un paso nuevo: si lo que se corrige ya no es lo último, no cambia nada.
 */
export function correct(
  request: OrderRequest,
  corrected: unknown,
  wanted: ClinicalEvent,
  check?: (draft: TurnDraft) => void,
): void {
  const { turn, patientId } = request;
  const { projection, turn: record } = turn.state;
  const target = projection.events.find(({ id }) => id === corrected);
  const origin = foreignOriginOf(turn, String(corrected));
  if (target?.patientId === patientId && origin !== null) {
    throw notAllowed(foreignCorrectionText(target, origin));
  }
  const last = undoableEvents(projection).get(patientId);
  if (!target || target.id !== last || target.kind !== wanted.kind) {
    const visit = engine.currentEpisode(projection, patientId);
    throw notAllowed(outdatedCorrectionText(patientId, visit, record.clock));
  }
  const event = { ...wanted, at: target.at };
  turn.commit((draft) => {
    requireRoomToUndo(draft, target, event);
    withdraw(draft, target, null, event.id);
    const detail = correctedText(target, event, draft.clock);
    draft.log({ type: 'anulacion', patientId, detail });
    // Sin el paso equivocado puede empezar a contar uno posterior, como «Empeoró». Al ponerse el
    // correcto en ese mismo lugar, vuelve a quedar como estaba.
    receive(draft, event, {
      check: () => check?.(draft),
      mayDisplace: (id) => projection.rejections.has(id),
    });
  });
}

function withdraw(
  draft: TurnDraft,
  target: ClinicalEvent,
  reason: AnnulmentReason | null,
  replacedBy: string | null,
): void {
  const { patientId, id } = target;
  const { projection } = draft.state;
  const visit = engine.currentEpisode(projection, patientId);
  draft.addOrder({ type: 'annulment', patientId, eventId: id, reason, replacedBy });
  draft.update({ projection: engine.annul(projection, id) });
  if (visit && target.kind === 'care_start') {
    reopenRequests(draft, visit, target.box, replacedBy !== null);
  }
}

/** Por triage vigente que reemplazó a otro: de qué categoría venía y cuándo se corrigió. */
export function categoryCorrections({ orders, projection }: TurnState) {
  const found = new Map<string, NonNullable<QueueRow['triage_corregido']>>();
  for (const { order, turnClock } of annulmentsIn(orders)) {
    if (order.replacedBy === null) continue;
    const before = projection.events.find(({ id }) => id === order.eventId);
    if (before?.kind !== 'triage') continue;
    found.set(order.replacedBy, {
      categoria_anterior: before.category,
      hora: parser.formatTime(turnClock),
    });
  }
  return found;
}

/** Después de anular ese paso, nadie volvió a registrarlo: repetir la orden pide lo que ya hay. */
function isStillUndone({ orders, receipts, projection }: TurnState, target: ClinicalEvent) {
  const visit = engine.currentEpisode(projection, target.patientId);
  const counts = (id: string) =>
    !projection.rejections.has(id) || (visit !== null && isWorseningOf(projection, visit, id));
  const annulment = annulmentsIn(orders).findLast(({ order }) => order.eventId === target.id);
  const annulledIn = annulment?.sequence ?? 0;
  return !receipts.some(
    ({ sequence, event }) =>
      sequence > annulledIn &&
      event.patientId === target.patientId &&
      stepOf(event.kind) === stepOf(target.kind) &&
      !projection.annulled.has(event.id) &&
      counts(event.id),
  );
}

/** Las dos salidas cierran la visita: son el mismo paso. */
function stepOf(kind: ClinicalEvent['kind']): ClinicalEvent['kind'] {
  return kind === 'hospitalization' ? 'discharge' : kind;
}
