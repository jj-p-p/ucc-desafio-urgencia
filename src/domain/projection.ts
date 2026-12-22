import { settleMinute } from './minute.ts';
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
    annulled: new Set(),
    saturationAlerts: [],
  };
}

export function project(
  rules: Rules,
  window: EventWindow,
  events: Iterable<ClinicalEvent>,
  annulled: Iterable<string> = [],
): Projection {
  const unique = new Map<string, ClinicalEvent>();
  for (const event of events) {
    if (!unique.has(event.id)) unique.set(event.id, event);
  }
  const base = { ...empty(rules, window), annulled: new Set(annulled) };
  return extend(base, [...unique.values()].sort(compareEvents));
}

export function annul(projection: Projection, eventId: string): Projection {
  const { rules, window, events, annulled } = projection;
  return project(rules, window, events, [...annulled, eventId]);
}

export function ingest(projection: Projection, event: ClinicalEvent): IngestResult {
  const { rules, window, events, rejections, annulled } = projection;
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
      : project(rules, window, events.toSpliced(position, 0, event), annulled);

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
  if (arrival?.kind !== 'arrival' || projection.annulled.has(arrivalId)) return null;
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
  const { rules, window, annulled } = base;
  // Listas propias de este cálculo: así se pueden modificar sin tocar las de `base`.
  const episodes = new Map<string, Episode[]>(
    Array.from(base.episodes, ([patientId, list]) => [patientId, [...list]]),
  );
  const rejections = new Map(base.rejections);
  const saturationAlerts = [...base.saturationAlerts];

  const { threshold, cooldown } = rules.saturation;
  // Se cuenta desde el primer minuto agregado: `base` no tiene nada posterior.
  const count = saturationCount(rules, Math.max(window.from, added[0]?.at ?? window.from));
  for (const list of episodes.values()) count.enter(list.at(-1));

  const apply = (event: ClinicalEvent): boolean => {
    const list = episodes.get(event.patientId) ?? [];
    const current = list.at(-1);
    const result = advance(current, event);
    if (typeof result === 'string') return false;
    count.leave(current);
    count.enter(result);
    if (event.kind !== 'arrival') list.pop();
    list.push(result);
    episodes.set(event.patientId, list);
    return true;
  };

  const checkSaturation = (at: Minute): void => {
    const last = saturationAlerts.at(-1);
    if (last && at - last.at < cooldown) return;
    const waiting = count.current();
    if (waiting >= threshold) saturationAlerts.push({ at, waiting });
  };

  const counted = added.filter(({ id }) => !annulled.has(id));
  for (const [at, sameMinute] of Map.groupBy(counted, (event) => event.at)) {
    if (at < window.from || at > window.to) {
      for (const event of sameMinute) rejections.set(event.id, 'outside_window');
      continue;
    }
    count.moveTo(at);
    const refused = settleMinute(sameMinute, (event, isRetry) => {
      const accepted = apply(event);
      // Se evalúa una vez por evento y otra al aceptarse, no en cada reintento.
      if (accepted || !isRetry) checkSaturation(at);
      return accepted;
    });
    for (const event of refused) {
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
    annulled,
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
