import type { ClinicalEvent, Episode, Projection } from '../domain/types.ts';
import { earlierText } from './order-texts.ts';
import {
  answer,
  notAllowed,
  type OrderRequest,
  receive,
  requireUpToDate,
  visitSeen,
} from './orders.ts';
import type { OrderResult } from './ports.ts';
import { invalid } from './requests.ts';
import { endedAt, endOf } from './turn-state.ts';
import {
  alreadyWorseText,
  notMoreUrgentText,
  notWaitingText,
  sameMinuteText,
  worsenedAfterEndText,
} from './worsening-texts.ts';

type Triage = Extract<ClinicalEvent, { kind: 'triage' }>;

/**
 * Empeoró mientras esperaba. Las reglas solo admiten un triage por visita, así que este queda
 * rechazado, con su hora: la persona pasa a «Por aclarar» sin perder su lugar ni su triage.
 */
export function registerWorsening(
  request: OrderRequest,
  event: ClinicalEvent,
  seen: unknown,
  time: unknown,
): OrderResult {
  const { turn } = request;
  const { projection, turn: record } = turn.state;
  const { clock } = record;
  if (event.kind !== 'triage') throw invalid('categoria: falta');
  const visit = visitSeen(request, seen);
  const { triage, stage, arrivalId } = visit;
  if (stage !== 'waiting' || !triage) throw notAllowed(notWaitingText(visit, clock));

  const [worst] = worseningsOf(projection, visit).sort((a, b) => a.category - b.category);
  if (worst?.category === event.category && (time === undefined || worst.at === event.at)) {
    return answer(request, arrivalId, false);
  }
  requireUpToDate(request, seen);
  const end = endedAt(request.turn.state);
  if (end !== null && event.at >= endOf(request.turn.state))
    throw notAllowed(worsenedAfterEndText(event, end));
  if (event.category >= triage.category) throw notAllowed(notMoreUrgentText(event, triage));
  if (worst && event.category >= worst.category) {
    throw notAllowed(alreadyWorseText(event, worst, clock));
  }
  // En un mismo minuto el orden es por código: este podría reemplazar al triage vigente.
  if (event.at === triage.at) throw notAllowed(sameMinuteText(event, triage, clock));
  if (event.at < triage.at) throw notAllowed(earlierText(event, triage.at, visit, clock));

  turn.commit((draft) => receive(draft, event, { expects: 'rechazado' }));
  return answer(request, arrivalId, true);
}

/** Triages de esa espera más urgentes que el vigente, que quedaron rechazados. De cualquier origen. */
export function worseningsOf(
  { events, rejections }: Projection,
  { patientId, triage }: Episode,
): Triage[] {
  if (!triage) return [];
  return events.filter(
    (event): event is Triage =>
      event.kind === 'triage' &&
      event.patientId === patientId &&
      event.at >= triage.at &&
      event.category < triage.category &&
      rejections.has(event.id),
  );
}
