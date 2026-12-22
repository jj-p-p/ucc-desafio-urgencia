import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Episode, Minute, RejectionReason } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { receiveEvent } from './intake.ts';
import {
  changedText,
  displacesText,
  earlierText,
  endedText,
  futureText,
  unknownPersonText,
} from './order-texts.ts';
import { FROM_BOARD } from './origin.ts';
import type { OrderResult } from './ports.ts';
import { contextOf, rejectionText } from './refusals.ts';
import { invalid, readEvent, readTime } from './requests.ts';
import { refuseWithoutRoom } from './room.ts';
import type { TurnSession } from './turn-session.ts';
import { endedAt, endOf, type TurnState } from './turn-state.ts';
import { undoableEvents } from './undoable.ts';
import { episodeView } from './views.ts';
import { visitToken } from './visits.ts';

/**
 * Lo común a las órdenes del tablero. Repetir una se reconoce por el estado de la persona: se
 * responde que ya estaba hecha solo si lo que pide es lo que hay. Todo lo demás que no se puede
 * hacer lanza, y como cada orden es una sola transacción, no queda nada a medias.
 */

export interface OrderRequest {
  readonly turn: TurnSession;
  readonly patientId: string;
  /** Cuerpo sin validar. */
  readonly command: unknown;
  readonly newEventId: () => string;
}

export function notAllowed(message: string): ApplicationError {
  return new ApplicationError('estado_no_permite', message);
}

/** El evento que la orden describe, ya validado. Sin `hora`, ocurre ahora. */
export function eventFor(
  { turn, patientId, newEventId }: OrderRequest,
  detail: object,
  time: unknown,
): ClinicalEvent {
  const { clock } = turn.state.turn;
  const event = readEvent({
    event_id: `${FROM_BOARD}${newEventId()}`,
    paciente_id: patientId,
    fecha_hora: parser.formatTime(time === undefined ? clock : readTime(time, 'hora')),
    ...detail,
  });
  if (event.at > clock) {
    throw new ApplicationError('solicitud_invalida', futureText(event, clock));
  }
  return event;
}

export function unknownPerson(patientId: string): ApplicationError {
  const text = `No se registró nada. ${unknownPersonText(patientId)}`;
  return new ApplicationError('paciente_no_encontrado', text);
}

/**
 * La visita que se vio en pantalla. Puede ser una anterior: sirve para reconocer que se repite una
 * orden cuya respuesta se cortó.
 */
export function visitSeen({ turn, patientId }: OrderRequest, seen: unknown): Episode {
  if (typeof seen !== 'string') throw invalid('visita: debe ser la que muestra el tablero');
  const { projection } = turn.state;
  const visits = projection.episodes.get(patientId);
  if (!visits && !projection.events.some((event) => event.patientId === patientId)) {
    throw unknownPerson(patientId);
  }
  // Un `event_id` no admite dos puntos: lo que va antes del primero es la llegada.
  const [arrivalId] = seen.split(':');
  const visit = visits?.find((known) => known.arrivalId === arrivalId);
  if (!visit) throw changed(turn.state, patientId);
  return visit;
}

/** Lo que mostraba la pantalla cambió después: una orden pensada para eso no se aplica a lo de hoy. */
export function requireUpToDate({ turn, patientId }: OrderRequest, seen: unknown): void {
  const visit = engine.currentEpisode(turn.state.projection, patientId);
  if (!visit || visitToken(turn.state, visit) !== seen) throw changed(turn.state, patientId);
}

function changed({ projection, turn }: TurnState, patientId: string): ApplicationError {
  const visit = engine.currentEpisode(projection, patientId);
  return notAllowed(changedText(patientId, visit, turn.clock));
}

/** El mismo motivo que recibiría otro sistema por enviar ese evento. */
export function refusal(
  { turn }: OrderRequest,
  event: ClinicalEvent,
  reason: RejectionReason,
): ApplicationError {
  const { projection, turn: record } = turn.state;
  return notAllowed(rejectionText(reason, event, contextOf(projection, event, record.clock)));
}

/** Registra un paso nuevo, posterior a todo lo que figura de esa persona. */
export function register(draft: TurnDraft, event: ClinicalEvent, check?: () => void): void {
  const { patientId, at } = event;
  const visit = engine.currentEpisode(draft.state.projection, patientId);
  const latest = visit && latestStepAt(visit);
  receive(draft, event, {
    check() {
      if (latest !== null && at < latest) {
        throw notAllowed(earlierText(event, latest, visit, draft.clock));
      }
      check?.();
    },
  });
}

export function receive(
  draft: TurnDraft,
  event: ClinicalEvent,
  options: {
    readonly expects?: 'aceptado' | 'rechazado';
    /** Va después de saber que cabe y que el turno sigue: esos motivos importan más. */
    readonly check?: () => void;
    /** Qué registros puede dejar sin efecto. Si falta, ninguno. */
    readonly mayDisplace?: (eventId: string) => boolean;
  } = {},
): void {
  const { expects = 'aceptado', check, mayDisplace = () => false } = options;
  const { projection, turn } = draft.state;
  const end = endedAt(draft.state);
  if (end !== null && event.at >= endOf(draft.state)) throw notAllowed(endedText(event, end));
  const noRoom = refuseWithoutRoom(draft, event);
  if (noRoom !== null) throw new ApplicationError('limite_del_turno', noRoom);
  check?.();
  const { resultado, motivo, invalidados } = receiveEvent(draft, event);
  if (resultado !== expects) throw notAllowed(motivo ?? '');
  if (!invalidados.every(mayDisplace)) {
    const visit = engine.currentEpisode(projection, event.patientId);
    throw notAllowed(displacesText(event, visit, turn.clock));
  }
}

export function latestStepAt({ closedAt, careStart, triage, arrivedAt }: Episode): Minute {
  return closedAt ?? careStart?.at ?? triage?.at ?? arrivedAt;
}

/** Cómo quedó la visita a la que se refería la orden, o la última si esa ya no existe. */
export function answer(
  { turn, patientId }: Pick<OrderRequest, 'turn' | 'patientId'>,
  arrivalId: string | undefined,
  isNew: boolean,
): OrderResult {
  const { projection } = turn.state;
  const visits = projection.episodes.get(patientId) ?? [];
  const visit = visits.find((known) => known.arrivalId === arrivalId) ?? visits.at(-1);
  return {
    isNew,
    response: {
      episodio: visit ? episodeView(turn.state, visit) : null,
      evento_anulable: undoableEvents(projection).get(patientId) ?? null,
    },
  };
}
