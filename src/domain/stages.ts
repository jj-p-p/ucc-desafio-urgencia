import type { ClinicalEvent, Episode, RejectionReason, Stage } from './types.ts';

/** Lo que hace cada evento cuando se acepta. Una llegada no parte de ninguna etapa. */
export const TRANSITIONS: Readonly<
  Record<ClinicalEvent['kind'], { readonly from: Stage | null; readonly to: Stage }>
> = {
  arrival: { from: null, to: 'arrived' },
  triage: { from: 'arrived', to: 'waiting' },
  care_start: { from: 'waiting', to: 'in_care' },
  discharge: { from: 'in_care', to: 'discharged' },
  hospitalization: { from: 'in_care', to: 'hospitalized' },
};

const NATURAL_ORDER: Readonly<Record<ClinicalEvent['kind'], number>> = {
  arrival: 0,
  triage: 1,
  care_start: 2,
  discharge: 3,
  hospitalization: 3,
};

/** La hora solo llega al minuto: dentro de él decide la etapa y luego el identificador. */
export function compareEvents(a: ClinicalEvent, b: ClinicalEvent): number {
  return a.at - b.at || NATURAL_ORDER[a.kind] - NATURAL_ORDER[b.kind] || (a.id < b.id ? -1 : 1);
}

/** Aplica un evento al episodio vigente de su persona. Devuelve el episodio nuevo o el rechazo. */
export function advance(
  current: Episode | undefined,
  event: ClinicalEvent,
): Episode | RejectionReason {
  if (event.kind === 'arrival') {
    if (current && current.closedAt === null) return 'stage_already_recorded';
    return {
      patientId: event.patientId,
      arrivalId: event.id,
      number: (current?.number ?? 0) + 1,
      stage: 'arrived',
      arrivedAt: event.at,
      triage: null,
      careStart: null,
      closedAt: null,
    };
  }
  if (!current) return 'no_arrival';
  if (current.closedAt !== null) return 'episode_closed';

  const stage = TRANSITIONS[event.kind].to;
  switch (event.kind) {
    case 'triage':
      if (current.triage) return 'stage_already_recorded';
      return {
        ...current,
        stage,
        triage: { eventId: event.id, at: event.at, category: event.category },
      };
    case 'care_start':
      if (!current.triage) return 'no_triage';
      if (current.careStart) return 'stage_already_recorded';
      return { ...current, stage, careStart: { at: event.at, box: event.box } };
    default:
      if (!current.triage) return 'no_triage';
      if (!current.careStart) return 'no_care_start';
      return { ...current, stage, closedAt: event.at };
  }
}
