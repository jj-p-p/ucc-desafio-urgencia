import type { Episode, Minute, Rules } from './types.ts';
import { escalationOf } from './waiting.ts';

/** Quien no está en la cola no cambia la cuenta. */
export interface SaturationCount {
  enter(episode: Episode | undefined): void;
  leave(episode: Episode | undefined): void;
  moveTo(at: Minute): void;
  /** Personas en la cola con la categoría que satura, a la hora del último `moveTo`. */
  current(): number;
}

/**
 * Lleva la cuenta sin recorrer la cola en cada evento. Cuando alguien entra ya se sabe en qué
 * minuto escalará: el cambio queda anotado y se suma cuando la hora llega ahí.
 */
export function saturationCount(rules: Rules, start: Minute): SaturationCount {
  const { category } = rules.saturation;
  const upcoming = new Map<Minute, number>();
  let now = start;
  let count = 0;

  const add = (at: Minute, change: number): void => {
    if (at <= now) count += change;
    else upcoming.set(at, (upcoming.get(at) ?? 0) + change);
  };

  /** Restar a alguien anula todo lo que sumó, también lo que todavía no ocurre. */
  const addPerson = (episode: Episode | undefined, change: 1 | -1): void => {
    if (!episode?.triage || episode.careStart) return;
    if (episode.triage.category === category) add(episode.triage.at, change);
    const escalation = escalationOf(rules, episode, Infinity);
    if (escalation?.from === category) add(escalation.crossedAt, -change);
    if (escalation?.to === category) add(escalation.crossedAt, change);
  };

  return {
    enter: (episode) => addPerson(episode, 1),
    leave: (episode) => addPerson(episode, -1),
    moveTo(at) {
      while (now < at) {
        now += 1;
        count += upcoming.get(now) ?? 0;
      }
    },
    current: () => count,
  };
}
