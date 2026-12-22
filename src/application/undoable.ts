import { engine } from '../domain/engine.ts';
import type { ClinicalEvent, Episode, Projection } from '../domain/types.ts';
import { originOf } from './origin.ts';

/**
 * Último paso de cada persona, si se registró en el tablero: es lo que se puede anular o corregir.
 * Se decide por la etapa y no por cuándo se registró.
 */
export function undoableEvents(projection: Projection): ReadonlyMap<string, string> {
  const { events, rejections, annulled } = projection;
  const undoable = new Map<string, string>();
  for (const event of events) {
    if (originOf(event.id) !== 'tablero') continue;
    if (rejections.has(event.id) || annulled.has(event.id)) continue;
    const visit = engine.currentEpisode(projection, event.patientId);
    if (visit && isLastStep(visit, event)) undoable.set(event.patientId, event.id);
  }
  return undoable;
}

function isLastStep(
  { stage, arrivalId, triage, careStart, closedAt }: Episode,
  { id, kind, at }: ClinicalEvent,
): boolean {
  switch (stage) {
    case 'arrived':
      return id === arrivalId;
    case 'waiting':
      return id === triage?.eventId;
    case 'in_care':
      return kind === 'care_start' && at === careStart?.at;
    case 'discharged':
    case 'hospitalized':
      return (kind === 'discharge' || kind === 'hospitalization') && at === closedAt;
  }
}
