import type { Episode } from '../domain/types.ts';
import { annulmentsIn, type TurnState } from './turn-state.ts';

/**
 * Marca opaca de una visita: su llegada y cuántas anulaciones lleva esa persona. Un `event_id` no
 * admite dos puntos, así que no hay dos lecturas posibles.
 */
export function visitToken({ orders }: TurnState, { arrivalId, patientId }: Episode): string {
  const annulments = annulmentsIn(orders).filter(({ order }) => order.patientId === patientId);
  return `${arrivalId}:${annulments.length}`;
}

/** Si queda alguien en la cola, en triage o en atención. */
export function hasPeople({ projection }: TurnState): boolean {
  return [...projection.episodes.values()].some((visits) => visits.at(-1)?.closedAt === null);
}

/** Personas cuya visita actual está en esa etapa, desde la que lleva más tiempo en ella. */
export function currentlyIn({ projection }: TurnState, stage: 'arrived' | 'in_care'): Episode[] {
  const since = ({ arrivedAt, careStart }: Episode) => careStart?.at ?? arrivedAt;
  return [...projection.episodes.values()]
    .flatMap((visits) => visits.slice(-1).filter((visit) => visit.stage === stage))
    .sort((a, b) => since(a) - since(b) || (a.patientId < b.patientId ? -1 : 1));
}
