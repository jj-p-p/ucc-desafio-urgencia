import { saturationCount } from './saturation.ts';
import { advance, compareEvents } from './stages.ts';
import type {
  ClinicalEvent,
  Episode,
  EventWindow,
  IngestResult,
  Minute,
  Projection,
  Rules,
} from './types.ts';

export function empty(rules: Rules, window: EventWindow): Projection {
  return {
    rules,
    window,
    events: [],
    episodes: new Map(),
    rejections: new Map(),
    saturationAlerts: [],
  };
}

export function project(
  rules: Rules,
  window: EventWindow,
  events: Iterable<ClinicalEvent>,
): Projection {
  const unique = new Map<string, ClinicalEvent>();
  for (const event of events) {
    if (!unique.has(event.id)) unique.set(event.id, event);
  }
  return extend(empty(rules, window), [...unique.values()].sort(compareEvents));
}

export function ingest(projection: Projection, event: ClinicalEvent): IngestResult {
  const { rules, window, events, rejections } = projection;
  // Una hora imposible no puede hacer pasar por atrasado todo lo que llegue después.
  const latest = events.findLast((known) => known.at <= window.to);
  const late = latest !== undefined && event.at < latest.at;

  const original = events.find((known) => known.id === event.id);
  if (original) {
    return {
      projection,
      outcome: 'duplicate',
      reason: rejections.get(event.id) ?? null,
      conflict: !sameContent(original, event),
      late,
      reconsidered: [],
      invalidated: [],
    };
  }

  // Solo un minuto nuevo se puede agregar al final: en uno ya procesado, el evento puede hacer
  // que se acepte otro de ese mismo minuto.
  const last = events.at(-1);
  const position = events.findLastIndex((known) => compareEvents(known, event) < 0) + 1;
  const next =
    last && event.at > last.at
      ? extend(projection, [event])
      : extend(empty(rules, window), events.toSpliced(position, 0, event));

  const reason = next.rejections.get(event.id) ?? null;
  return {
    projection: next,
    outcome: reason ? 'rejected' : 'accepted',
    reason,
    conflict: false,
    late,
    reconsidered: [...rejections.keys()].filter((id) => !next.rejections.has(id)),
    invalidated: [...next.rejections.keys()].filter((id) => id !== event.id && !rejections.has(id)),
  };
}

export function currentEpisode(projection: Projection, patientId: string): Episode | null {
  return projection.episodes.get(patientId)?.at(-1) ?? null;
}

export function episodeOf(projection: Projection, arrivalId: string): Episode | null {
  const arrival = projection.events.find((event) => event.id === arrivalId);
  if (arrival?.kind !== 'arrival') return null;
  if (projection.rejections.get(arrivalId) === 'outside_window') return null;
  const episodes = projection.episodes.get(arrival.patientId);
  return (
    episodes?.find((episode) => episode.arrivalId === arrivalId) ??
    // Una llegada solo se rechaza si había un episodio abierto: es el último que empezó antes.
    episodes?.findLast((episode) => episode.arrivedAt <= arrival.at) ??
    null
  );
}

/** Agrega eventos en orden canónico, todos de minutos posteriores a los que `base` ya tiene. */
function extend(base: Projection, added: readonly ClinicalEvent[]): Projection {
  const { rules, window } = base;
  const episodes = new Map(base.episodes);
  const rejections = new Map(base.rejections);
  const saturationAlerts = [...base.saturationAlerts];

  const { threshold, cooldown } = rules.saturation;
  const count = saturationCount(rules, Math.max(window.from, added[0]?.at ?? window.from));
  for (const list of episodes.values()) count.enter(list.at(-1));

  const apply = (event: ClinicalEvent): boolean => {
    const previous = episodes.get(event.patientId) ?? [];
    const current = previous.at(-1);
    const result = advance(current, event);
    if (typeof result === 'string') return false;
    count.leave(current);
    count.enter(result);
    const closed = event.kind === 'arrival' ? previous : previous.slice(0, -1);
    episodes.set(event.patientId, [...closed, result]);
    return true;
  };

  const checkSaturation = (at: Minute): void => {
    const last = saturationAlerts.at(-1);
    if (last && at - last.at < cooldown) return;
    const waiting = count.current();
    if (waiting >= threshold) saturationAlerts.push({ at, waiting });
  };

  for (const [at, sameMinute] of Map.groupBy(added, (event) => event.at)) {
    if (at < window.from || at > window.to) {
      for (const event of sameMinute) rejections.set(event.id, 'outside_window');
      continue;
    }
    count.moveTo(at);
    // Los rechazados se reintentan mientras alguno avance: un alta y una llegada del mismo minuto
    // valen ambas, aunque la llegada se ordene antes.
    let pending = sameMinute;
    let attempted: number;
    do {
      attempted = pending.length;
      pending = pending.filter((event) => {
        const accepted = apply(event);
        // Se evalúa una vez por evento y otra al aceptarse. Un reintento rechazado no cambia nada.
        if (accepted || pending === sameMinute) checkSaturation(at);
        return !accepted;
      });
    } while (pending.length < attempted);
    for (const event of pending) {
      const reason = advance(episodes.get(event.patientId)?.at(-1), event);
      if (typeof reason === 'string') rejections.set(event.id, reason);
    }
  }

  return {
    rules,
    window,
    events: [...base.events, ...added],
    episodes,
    rejections,
    saturationAlerts,
  };
}

function sameContent(a: ClinicalEvent, b: ClinicalEvent): boolean {
  return (
    a.kind === b.kind && a.patientId === b.patientId && a.at === b.at && detailOf(a) === detailOf(b)
  );
}

function detailOf(event: ClinicalEvent): string | number | null {
  if (event.kind === 'triage') return event.category;
  return event.kind === 'care_start' ? event.box : null;
}
