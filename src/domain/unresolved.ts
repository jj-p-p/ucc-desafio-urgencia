import type {
  Category,
  ClearedEvents,
  ClinicalEvent,
  Episode,
  Minute,
  Projection,
  Unresolved,
  UnresolvedCause,
} from './types.ts';

/** Para ordenar: quien no tiene triage va después de C5. */
const NO_CATEGORY = 6;

export function unresolved(
  projection: Projection,
  cleared: ClearedEvents = new Set(),
): readonly Unresolved[] {
  const { events, rejections, episodes } = projection;
  const allRejected = events.filter(
    ({ id, patientId }) => rejections.has(id) && !cleared.has(`${patientId}:${id}`),
  );

  const people: Unresolved[] = [];
  for (const [patientId, rejected] of Map.groupBy(allRejected, (event) => event.patientId)) {
    const isInWindow = ({ id }: ClinicalEvent) => rejections.get(id) !== 'outside_window';
    const signs = rejected.filter(({ kind }) => kind === 'arrival' || kind === 'triage');
    // Un inicio de atención también dice que ya no espera, aunque se haya rechazado.
    const attended = rejected.findLast(
      (event) => event.kind === 'care_start' && isInWindow(event) && !precedesTriage(event, signs),
    );
    const suspects = signs.filter(({ at }) => !attended || at > attended.at);
    const [previous, episode] = lastTwo(episodes.get(patientId));
    const inWindow = suspects.filter(isInWindow);
    const explanation =
      duplicatedCode(episode, inWindow) ??
      uncountedTriage(previous, episode, inWindow) ??
      explain(episode, suspects, inWindow);
    const first = explanation?.events[0];
    if (!explanation || !first) {
      const closing = closedAfterAnnulment(projection, episode, rejected);
      if (closing) people.push(closing);
      continue;
    }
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

/** Aquí se dijo que no pasó y otro sistema dice que salió: hay que preguntar a alguien. */
function closedAfterAnnulment(
  { events, annulled }: Projection,
  episode: Episode | undefined,
  rejected: readonly ClinicalEvent[],
): Unresolved | null {
  if (episode?.stage !== 'waiting' || !episode.triage) return null;
  const { patientId, triage } = episode;
  const wasUndone = events.some(
    (event) =>
      event.kind === 'care_start' &&
      event.patientId === patientId &&
      event.at >= triage.at &&
      annulled.has(event.id),
  );
  const closing = rejected.find(
    ({ kind, at }) => (kind === 'discharge' || kind === 'hospitalization') && at >= triage.at,
  );
  if (!wasUndone || !closing) return null;
  return {
    patientId,
    cause: 'closed_after_annulment',
    category: triage.category,
    since: closing.at,
    eventIds: [closing.id],
  };
}

interface Explanation {
  readonly cause: UnresolvedCause;
  readonly events: readonly ClinicalEvent[];
}

/**
 * Una llegada repetida sola puede ser un registro doble; si además trae su triage, puede ser otra
 * persona. No depende de lo que le pase después a la primera: que ella pase a un box no dice nada
 * de la segunda.
 */
function duplicatedCode(
  episode: Episode | undefined,
  rejected: readonly ClinicalEvent[],
): Explanation | null {
  if (!episode) return null;
  const { arrivedAt, careStart } = episode;
  const whileWaiting = rejected.filter(
    ({ at }) => at >= arrivedAt && (!careStart || at < careStart.at),
  );
  const arrival = whileWaiting.find(({ kind }) => kind === 'arrival');
  const triages = whileWaiting.filter(
    ({ kind, at }) => arrival && kind === 'triage' && at >= arrival.at,
  );
  if (!arrival || triages.length === 0) return null;
  return { cause: 'duplicated_code', events: [arrival, ...triages] };
}

/**
 * Solo figura esperando triage, pero alguien ya la evaluó como urgente. Lo que se rechazó durante la
 * visita anterior era una reevaluación de esa visita, salvo que ya hubiera vuelto a llegar.
 */
function uncountedTriage(
  previous: Episode | undefined,
  episode: Episode | undefined,
  inWindow: readonly ClinicalEvent[],
): Explanation | null {
  if (episode?.stage !== 'arrived') return null;
  const closedAt = previous?.closedAt ?? -Infinity;
  const returned = previous?.careStart ? laterVisit(inWindow, previous.careStart.at) : [];
  const events = inWindow.filter(
    (event) =>
      event.kind === 'triage' &&
      event.category <= 2 &&
      (event.at >= closedAt || returned.includes(event)),
  );
  return events.length > 0 ? { cause: 'uncounted_triage', events } : null;
}

function lastTwo(visits: readonly Episode[] = []) {
  return [visits.at(-2), visits.at(-1)] as const;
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
  const visit = careStart ? laterVisit(inWindow, careStart.at) : [];
  // Llegar y tener triage son dos señales de otra visita. Una llegada sola puede ser un registro
  // repetido, y si es real, su triage la confirma.
  const isConfirmed = visit.some(({ kind }) => kind === 'triage');
  if (closedAt !== null) {
    // El cierre pudo registrarse tarde: no puede esconder a quien ya había vuelto.
    if (isConfirmed) return { cause: 'missing_arrival', events: visit };
    // Incluye el minuto del cierre: no se sabe qué ocurrió primero y callar puede ocultar a
    // alguien.
    const events = inWindow.filter(({ at }) => at >= closedAt);
    return events.length > 0
      ? { cause: 'missing_arrival', events }
      : { cause: 'outside_window', events: rejected.filter(({ at }) => at >= closedAt) };
  }
  if (careStart) {
    const isLater = visit.some(({ at }) => at > careStart.at);
    return isConfirmed || isLater ? { cause: 'missing_close', events: visit } : null;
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

/**
 * Una atención no empieza entre la llegada y su triage: esa hora está mal, y no puede esconder a
 * quien se clasificó después.
 */
function precedesTriage({ at }: ClinicalEvent, signs: readonly ClinicalEvent[]): boolean {
  const previous = signs.findLast((sign) => sign.at <= at);
  const next = signs.find((sign) => sign.at > at);
  return previous?.kind === 'arrival' && next?.kind === 'triage';
}

/**
 * Lo rechazado desde la primera llegada posterior al inicio de la atención. Un triage anterior es
 * una reevaluación de la visita vigente.
 */
function laterVisit(events: readonly ClinicalEvent[], careStartedAt: Minute) {
  const start = events.findIndex(({ kind, at }) => kind === 'arrival' && at >= careStartedAt);
  return start === -1 ? [] : events.slice(start);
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
