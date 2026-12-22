import type { AnnulmentReason } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import {
  alreadyAnnulledText,
  annulledText,
  laterRecordText,
  notFromBoardText,
  requestedBoxText,
  UNKNOWN_RECORD_TEXT,
} from './annulment-texts.ts';
import { assignmentFor, isOpen, reopenRequests, settleCareStarts } from './assignments.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { recordFacts } from './journal.ts';
import { answer, notAllowed } from './orders.ts';
import { originOf } from './origin.ts';
import type { OrderResult } from './ports.ts';
import { fieldsOf, invalid } from './requests.ts';
import type { TurnSession } from './turn-session.ts';
import type { TurnState } from './turn-state.ts';
import { undoableEvents } from './undoable.ts';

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
  const origin = originOf(eventId);
  if (origin !== 'tablero') {
    throw notAllowed(notFromBoardText(patientId, turn.isScripted(eventId) ? 'simulacion' : origin));
  }
  if (undoableEvents(projection).get(patientId) !== eventId) {
    throw notAllowed(laterRecordText(patientId, visit, record.clock));
  }
  const request = visit && assignmentFor(turn.state, visit);
  if (target.kind === 'triage' && request && isOpen(request)) {
    throw notAllowed(requestedBoxText(patientId));
  }
  turn.commit((draft) => {
    withdraw(draft, target, motivo);
    recordFacts(draft);
    settleCareStarts(draft);
  });
  return answer({ turn, patientId }, visit?.arrivalId, true);
}

function isReason(value: unknown): value is AnnulmentReason {
  return REASONS.includes(value);
}

function withdraw(draft: TurnDraft, target: ClinicalEvent, reason: AnnulmentReason): void {
  const { patientId, id } = target;
  const before = engine.currentEpisode(draft.state.projection, patientId);
  draft.addOrder({ type: 'annulment', patientId, eventId: id, reason, replacedBy: null });
  const projection = engine.annul(draft.state.projection, id);
  draft.update({ projection });
  const isWaitingAgain = engine.currentEpisode(projection, patientId)?.stage === 'waiting';
  draft.log({
    type: 'anulacion',
    patientId,
    detail: annulledText(target, isWaitingAgain, draft.clock),
  });
  if (before && target.kind === 'care_start') reopenRequests(draft, before, target.box);
}

/** Después de anular ese paso, nadie volvió a registrarlo: repetir la orden pide lo que ya hay. */
function isStillUndone({ orders, receipts, projection }: TurnState, target: ClinicalEvent) {
  const annulledIn = orders.findLast(({ order }) => order.eventId === target.id)?.sequence ?? 0;
  return !receipts.some(
    ({ sequence, event }) =>
      sequence > annulledIn &&
      event.patientId === target.patientId &&
      stepOf(event.kind) === stepOf(target.kind) &&
      !projection.annulled.has(event.id) &&
      !projection.rejections.has(event.id),
  );
}

/** Las dos salidas cierran la visita: son el mismo paso. */
function stepOf(kind: ClinicalEvent['kind']): ClinicalEvent['kind'] {
  return kind === 'hospitalization' ? 'discharge' : kind;
}
