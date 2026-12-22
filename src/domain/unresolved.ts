import type {
  Category,
  ClinicalEvent,
  Episode,
  Projection,
  Unresolved,
  UnresolvedCause,
} from './types.ts';

/** Para ordenar: quien no tiene triage va después de C5. */
const NO_CATEGORY = 6;

export function unresolved(projection: Projection): readonly Unresolved[] {
  const { events, rejections, episodes } = projection;
  const suspects = events.filter(
    ({ id, kind }) => rejections.has(id) && (kind === 'arrival' || kind === 'triage'),
  );

  const people: Unresolved[] = [];
  for (const [patientId, rejected] of Map.groupBy(suspects, (event) => event.patientId)) {
    const inWindow = rejected.filter(({ id }) => rejections.get(id) !== 'outside_window');
    const explanation = explain(episodes.get(patientId)?.at(-1), rejected, inWindow);
    const first = explanation?.events[0];
    if (!explanation || !first) continue;
    people.push({
      patientId,
      cause: explanation.cause,
      category: mostUrgent(explanation.events),
      since: first.at,
      eventIds: explanation.events.map(({ id }) => id),
    });
  }
  return people.sort(
    (a, b) =>
      (a.category ?? NO_CATEGORY) - (b.category ?? NO_CATEGORY) ||
      a.since - b.since ||
      (a.patientId < b.patientId ? -1 : 1),
  );
}

interface Explanation {
  readonly cause: UnresolvedCause;
  readonly events: readonly ClinicalEvent[];
}

/** Una lista de eventos vacía significa que no hay nada que aclarar. */
function explain(
  episode: Episode | undefined,
  rejected: readonly ClinicalEvent[],
  inWindow: readonly ClinicalEvent[],
): Explanation | null {
  if (!episode) {
    return inWindow.length > 0
      ? { cause: 'missing_arrival', events: inWindow }
      : { cause: 'outside_window', events: rejected };
  }
  const { arrivedAt, triage, careStart, closedAt } = episode;
  if (closedAt !== null) {
    // Incluye el minuto del cierre: no se sabe qué ocurrió primero y callar puede ocultar a
    // alguien. Una llegada nunca aparece aquí, porque después de un cierre siempre se acepta.
    return { cause: 'missing_arrival', events: inWindow.filter(({ at }) => at >= closedAt) };
  }
  if (careStart) {
    const events = inWindow.filter(({ at }) => at > careStart.at);
    // Un triage solo puede ser una reevaluación durante la atención.
    return events.some(({ kind }) => kind === 'arrival')
      ? { cause: 'missing_close', events }
      : null;
  }
  if (triage) {
    // Lo anterior a esta llegada es una evaluación más antigua que la vigente.
    const events = inWindow.filter(
      (event) =>
        event.kind === 'triage' && event.at >= arrivedAt && event.category < triage.category,
    );
    return { cause: 'more_urgent_triage', events };
  }
  return null;
}

function mostUrgent(events: readonly ClinicalEvent[]): Category | null {
  let category: Category | null = null;
  for (const event of events) {
    if (event.kind === 'triage' && (category === null || event.category < category)) {
      category = event.category;
    }
  }
  return category;
}
