import type { HandoverResponse } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Minute } from '../domain/types.ts';
import { ApplicationError } from './errors.ts';
import { readTime } from './requests.ts';
import { unconfirmedExits } from './stays.ts';
import { timeText } from './texts.ts';
import { annulmentsIn, type TurnState } from './turn-state.ts';
import { futureTimeText } from './turn-texts.ts';

/** Lo que recibe quien entra: qué pasó desde una hora, con lo que se sabe ahora. */

const DEFAULT_MINUTES = 180;

/** Sin `desde`, las últimas tres horas o lo que lleve el turno. */
export function handoverOf(state: TurnState, desde: string | undefined): HandoverResponse {
  const { projection, outages, turn } = state;
  const { clock } = turn;
  const from =
    desde === undefined
      ? Math.max(clock - DEFAULT_MINUTES, turn.startsAt)
      : readTime(desde, 'desde');
  if (from > clock) {
    throw new ApplicationError('solicitud_invalida', futureTimeText(timeText(clock, clock)));
  }
  // Lo de esa misma hora ya estaba: si no, se contaría también en el relevo anterior.
  const isRecent = (at: Minute | null | undefined) =>
    at !== null && at !== undefined && at > from && at <= clock;
  const visits = [...projection.episodes.values()].flat();
  const before = engine.queueAt(projection, from);
  const now = engine.queueAt(projection, clock);
  const isOverdue = ({ overdue }: { readonly overdue: number }) => overdue > 0;
  const { annulled, corrected } = undoneSince(state, isRecent);
  return {
    desde: parser.formatTime(from),
    hora: parser.formatTime(clock),
    cola: { antes: before.length, ahora: now.length },
    excedidos: { antes: before.filter(isOverdue).length, ahora: now.filter(isOverdue).length },
    llegadas: visits.filter(({ arrivedAt }) => isRecent(arrivedAt)).length,
    triages: visits.filter(({ triage }) => isRecent(triage?.at)).length,
    pasos_a_box: visits.filter(({ careStart }) => isRecent(careStart?.at)).length,
    salidas: visits.filter(({ closedAt }) => isRecent(closedAt)).length,
    salidas_por_confirmar: unconfirmedExits(state),
    anulaciones: annulled.length,
    llegadas_anuladas: annulled
      .filter(({ kind }) => kind === 'arrival')
      .map(({ patientId, at }) => ({ paciente_id: patientId, hora: parser.formatTime(at) })),
    correcciones: {
      total: corrected.length,
      bajaron: corrected.filter(([wrong, right]) => right > wrong).length,
    },
    camas_sin_respuesta: outages
      .filter(({ to }) => to === null || to > from)
      .map(({ from: since, to }) => ({
        desde: parser.formatTime(since),
        hasta: to === null ? null : parser.formatTime(to),
      })),
  };
}

/** Lo que se deshizo en ese rato, sin importar de cuándo era. Una corrección no es una anulación. */
function undoneSince(state: TurnState, isRecent: (at: Minute) => boolean) {
  const eventOf = (wanted: string | null): ClinicalEvent | undefined =>
    state.projection.events.find(({ id }) => id === wanted);
  const annulled: ClinicalEvent[] = [];
  /** Categoría equivocada y la correcta. */
  const corrected: [number, number][] = [];
  for (const { turnClock, order } of annulmentsIn(state.orders)) {
    const event = isRecent(turnClock) && eventOf(order.eventId);
    if (!event) continue;
    if (order.reason !== null) annulled.push(event);
    const right = eventOf(order.replacedBy);
    if (event.kind === 'triage' && right?.kind === 'triage') {
      corrected.push([event.category, right.category]);
    }
  }
  return { annulled, corrected };
}
