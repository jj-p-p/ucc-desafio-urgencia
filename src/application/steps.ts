import { sameBox } from '../domain/boxes.ts';
import { engine } from '../domain/engine.ts';
import type { ClinicalEvent, Episode } from '../domain/types.ts';
import { correct } from './annulments.ts';
import {
  alreadyInCareText,
  alreadyLeftText,
  alreadyTriagedText,
  earlierText,
} from './order-texts.ts';
import {
  answer,
  eventFor,
  notAllowed,
  type OrderRequest,
  receive,
  refusal,
  register,
  requireUpToDate,
  visitSeen,
} from './orders.ts';
import type { OrderResult } from './ports.ts';
import { fieldsOf, invalid } from './requests.ts';
import type { TurnState } from './turn-state.ts';
import { undoableEvents } from './undoable.ts';
import { registerWorsening } from './worsening.ts';

/** Los pasos de una visita, registrados por una persona desde el tablero. */

/** Con hora, repetir es pedir la misma que figura; sin hora, basta con que ya sea así. */
const isSameTime = (time: unknown, wanted: number, known: number | undefined) =>
  time === undefined || wanted === known;

function refuseCorrectedTime(corrected: unknown, time: unknown): void {
  if (corrected !== undefined && time !== undefined) {
    throw invalid('hora: una corrección conserva la hora original');
  }
}

export function registerArrival(request: OrderRequest): OrderResult {
  const { turn, command } = request;
  const patientId = knownCode(turn.state, request.patientId);
  const { hora } = fieldsOf(command);
  const event = eventFor({ ...request, patientId }, { tipo: 'llegada' }, hora);
  const visit = engine.currentEpisode(turn.state.projection, patientId);
  if (visit?.stage === 'arrived' && isSameTime(hora, event.at, visit.arrivedAt)) {
    return answer({ ...request, patientId }, visit.arrivalId, false);
  }
  if (visit && visit.closedAt === null) throw refusal(request, event, 'stage_already_recorded');
  turn.commit((draft) => register(draft, event));
  return answer({ ...request, patientId }, event.id, true);
}

/** Quien escribe «pac-1» habla de PAC-1, si ya está en el turno. */
function knownCode({ projection }: TurnState, typed: string): string {
  const wanted = typed.trim().toUpperCase();
  const known = projection.events.find(({ patientId }) => patientId.toUpperCase() === wanted);
  return known?.patientId ?? wanted;
}

export function registerTriage(request: OrderRequest): OrderResult {
  const { turn, patientId, command } = request;
  const { visita, categoria, hora, corrige, empeoro } = fieldsOf(command);
  if (empeoro !== undefined && typeof empeoro !== 'boolean') {
    throw invalid('empeoro: debe ser verdadero o falso');
  }
  if (empeoro && corrige !== undefined) {
    throw invalid('empeoro y corrige: son dos cosas distintas, envía solo una');
  }
  refuseCorrectedTime(corrige, hora);
  const event = eventFor(request, { tipo: 'triage', categoria }, hora);
  if (empeoro) return registerWorsening(request, event, visita, hora);
  const visit = visitSeen(request, visita);
  const { triage, careStart, closedAt } = visit;
  if (triage?.category === categoria && isSameTime(hora, event.at, triage?.at)) {
    return answer(request, visit.arrivalId, false);
  }
  if (corrige !== undefined) {
    correct(request, corrige, event);
    return answer(request, visit.arrivalId, true);
  }
  if (closedAt !== null) throw refusal(request, event, 'episode_closed');
  if (careStart) throw refusal(request, event, 'stage_already_recorded');
  if (triage) throw notAllowed(alreadyTriagedText(patientId, triage.category));
  requireUpToDate(request, visita);
  turn.commit((draft) => register(draft, event));
  return answer(request, visit.arrivalId, true);
}

export function startCare(request: OrderRequest): OrderResult {
  const { turn, patientId, command } = request;
  const { visita, box, hora, corrige } = fieldsOf(command);
  refuseCorrectedTime(corrige, hora);
  const event = eventFor(request, { tipo: 'inicio_atencion', box: boxName(box) }, hora);
  const visit = visitSeen(request, visita);
  const { careStart, closedAt } = visit;
  if (careStart && isSameStart(careStart, event) && isSameTime(hora, event.at, careStart.at)) {
    return answer(request, visit.arrivalId, false);
  }
  if (corrige !== undefined) {
    correct(request, corrige, event);
    return answer(request, visit.arrivalId, true);
  }
  if (closedAt !== null) throw refusal(request, event, 'episode_closed');
  if (careStart) {
    const { projection, turn: record } = turn.state;
    const advice = isSameStart(careStart, event) ? 'time' : 'box';
    const isFromBoard = undoableEvents(projection).has(patientId);
    throw notAllowed(
      alreadyInCareText(patientId, careStart, record.clock, isFromBoard ? advice : null),
    );
  }
  if (!visit.triage) throw refusal(request, event, 'no_triage');
  requireUpToDate(request, visita);
  turn.commit((draft) => register(draft, event));
  return answer(request, visit.arrivalId, true);
}

function isSameStart(careStart: NonNullable<Episode['careStart']>, event: ClinicalEvent): boolean {
  return event.kind === 'care_start' && sameBox(careStart.box, event.box);
}

/** Escrito a mano, «box 1» es el BOX-1 del resto del turno. */
function boxName(typed: unknown): unknown {
  return typeof typed === 'string' ? typed.trim().toUpperCase().replace(/\s+/g, '-') : typed;
}

export function endCare(request: OrderRequest): OrderResult {
  const { turn, patientId, command } = request;
  const { visita, tipo, hora } = fieldsOf(command);
  if (tipo !== 'alta' && tipo !== 'hospitalizacion') {
    throw invalid('tipo: debe ser alta u hospitalizacion');
  }
  const event = eventFor(request, { tipo }, hora);
  const visit = visitSeen(request, visita);
  const { careStart, closedAt } = visit;
  if (!careStart) throw refusal(request, event, 'no_care_start');
  if (closedAt === null) {
    requireUpToDate(request, visita);
    turn.commit((draft) => register(draft, event));
    return answer(request, visit.arrivalId, true);
  }
  const isSameType = (visit.stage === 'discharged') === (tipo === 'alta');
  if (isSameType && isSameTime(hora, event.at, closedAt)) {
    return answer(request, visit.arrivalId, false);
  }
  if (event.at >= closedAt) {
    throw notAllowed(alreadyLeftText(patientId, closedAt, turn.state.turn.clock));
  }
  requireUpToDate(request, visita);
  leaveEarlier(request, event, visit, careStart.at);
  return answer(request, visit.arrivalId, true);
}

/**
 * La salida se registró tarde y ocurrió antes. Vale la más temprana y la otra queda rechazada; si la
 * persona volvió entre las dos, su llegada y su triage se aceptan solos.
 */
function leaveEarlier(
  { turn }: OrderRequest,
  event: ClinicalEvent,
  visit: Episode,
  startedAt: number,
): void {
  const { projection } = turn.state;
  const exits = new Set(
    projection.events
      .filter(({ kind }) => kind === 'discharge' || kind === 'hospitalization')
      .map(({ id }) => id),
  );
  turn.commit((draft) =>
    receive(draft, event, {
      check() {
        if (event.at < startedAt) {
          throw notAllowed(earlierText(event, startedAt, visit, draft.clock));
        }
      },
      mayDisplace: (eventId) => exits.has(eventId),
    }),
  );
}
