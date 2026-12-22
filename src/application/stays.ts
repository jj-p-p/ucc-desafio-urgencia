import type { CareRow, UnconfirmedExits } from '../contract.ts';
import { parser } from '../domain/parse.ts';
import { EXIT_OVERDUE_AFTER, EXIT_UNCONFIRMED_AFTER } from '../domain/rules.ts';
import type { Episode, Minute } from '../domain/types.ts';
import { notInCareText, stayAfterEndText, stayText } from './order-texts.ts';
import { answer, notAllowed, type OrderRequest, requireUpToDate, visitSeen } from './orders.ts';
import type { OrderResult } from './ports.ts';
import { fieldsOf } from './requests.ts';
import { requireRoomForOrder } from './room.ts';
import { endedAt, type TurnState } from './turn-state.ts';
import { currentlyIn } from './visits.ts';

/**
 * Salidas que quizá nadie registró. Se deduce de cuánto lleva la persona en su box; nunca le da la
 * salida ni cambia la cola, las métricas o las alertas.
 */

/** Una persona dice que sigue en su box: la cuenta parte otra vez. */
export function confirmStay(request: OrderRequest): OrderResult {
  const { turn, patientId, command } = request;
  const { visita } = fieldsOf(command);
  const visit = visitSeen(request, visita);
  const { careStart, closedAt } = visit;
  const { clock } = turn.state.turn;
  if (!careStart || closedAt !== null) throw notAllowed(notInCareText(patientId, visit, clock));
  if (confirmedAt(turn.state, visit) === clock) return answer(request, visit.arrivalId, false);
  requireUpToDate(request, visita);
  turn.commit((draft) => {
    const end = endedAt(draft.state);
    if (end !== null) throw notAllowed(stayAfterEndText(patientId, careStart.box, end));
    requireRoomForOrder(draft, patientId);
    draft.addOrder({ type: 'stay', patientId, arrivalId: visit.arrivalId });
    draft.log({ type: 'aclaracion', patientId, detail: stayText(patientId, careStart.box) });
  });
  return answer(request, visit.arrivalId, true);
}

export function exitView(
  state: TurnState,
  visit: Episode,
): Pick<CareRow, 'salida' | 'confirmada_a_las'> {
  const confirmed = confirmedAt(state, visit);
  return {
    salida: exitStatus(state, visit),
    confirmada_a_las: confirmed === null ? null : parser.formatTime(confirmed),
  };
}

export function unconfirmedExits(state: TurnState): UnconfirmedExits {
  const statuses = currentlyIn(state, 'in_care').map((visit) => exitStatus(state, visit));
  return {
    total: statuses.filter((status) => status !== 'en_plazo').length,
    atrasadas: statuses.filter((status) => status === 'atrasada').length,
  };
}

function exitStatus(state: TurnState, visit: Episode): CareRow['salida'] {
  const { clock } = state.turn;
  const minutes = clock - (confirmedAt(state, visit) ?? visit.careStart?.at ?? clock);
  if (minutes > EXIT_OVERDUE_AFTER) return 'atrasada';
  return minutes > EXIT_UNCONFIRMED_AFTER ? 'por_confirmar' : 'en_plazo';
}

/**
 * La última vez que alguien dijo que sigue ahí. Corregir el box no la borra: es la misma atención.
 * Anular el paso sí, y también un paso más nuevo que llegó atrasado.
 */
function confirmedAt({ orders, projection }: TurnState, visit: Episode): Minute | null {
  const { patientId, arrivalId, careStart } = visit;
  const isCareStart = (eventId: string) =>
    projection.events.some(({ id, kind }) => id === eventId && kind === 'care_start');
  for (const { order, turnClock } of orders.toReversed()) {
    if (order.type === 'extension' || order.patientId !== patientId) continue;
    if (order.type === 'annulment' && order.reason !== null && isCareStart(order.eventId)) {
      return null;
    }
    if (order.type === 'stay' && order.arrivalId === arrivalId) {
      return careStart && turnClock >= careStart.at ? turnClock : null;
    }
  }
  return null;
}
