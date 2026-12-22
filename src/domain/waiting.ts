import type { Category, Episode, Escalation, Minute, Rules } from './types.ts';

/** Está en la cola a esa hora: ya tiene triage y todavía no empieza su atención. */
export function isWaiting(
  episode: Episode,
  at: Minute,
): episode is Episode & { readonly triage: NonNullable<Episode['triage']> } {
  const { triage, careStart } = episode;
  return triage !== null && triage.at <= at && (careStart === null || careStart.at > at);
}

/** Espera desde el triage. Deja de correr cuando empieza la atención. */
export function waitedSinceTriage(episode: Episode, triagedAt: Minute, at: Minute): number {
  return Math.min(at, episode.careStart?.at ?? at) - triagedAt;
}

export function escalationOf(rules: Rules, episode: Episode, at: Minute): Escalation | null {
  const { triage } = episode;
  if (!triage || !rules.escalatingCategories.includes(triage.category)) return null;
  const limit = rules.escalationFactor * rules.targets[triage.category];
  if (waitedSinceTriage(episode, triage.at, at) <= limit) return null;
  return {
    from: triage.category,
    to: (triage.category - 1) as Category,
    crossedAt: triage.at + Math.floor(limit) + 1,
  };
}

/** Mismo texto que los ejemplos oficiales. */
export function escalationReason(rules: Rules, { from, to }: Escalation, waited: number): string {
  const { escalationFactor, targets } = rules;
  return `escalada de C${from} a C${to}: espera ${waited} min > ${escalationFactor} x ${targets[from]} min`;
}
