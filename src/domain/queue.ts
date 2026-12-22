import type { Minute, Projection, QueueEntry } from './types.ts';
import { escalationOf, escalationReason, isWaiting, waitedSinceTriage } from './waiting.ts';

/**
 * No hace falta rehacer la proyección para consultar una hora pasada: cada etapa guarda su hora y
 * un evento posterior no cambia las anteriores.
 */
export function queueAt(projection: Projection, at: Minute): readonly QueueEntry[] {
  const { rules, episodes } = projection;
  const waiting: Array<{ arrivedAt: Minute; entry: Omit<QueueEntry, 'position'> }> = [];

  for (const list of episodes.values()) {
    const episode = list.findLast(({ arrivedAt }) => arrivedAt <= at);
    if (!episode || !isWaiting(episode, at)) continue;
    const { patientId, triage, arrivedAt } = episode;
    const target = rules.targets[triage.category];
    const waited = waitedSinceTriage(episode, triage.at, at);
    const escalation = escalationOf(rules, episode, at);
    waiting.push({
      arrivedAt,
      entry: {
        patientId,
        triageCategory: triage.category,
        effectiveCategory: escalation?.to ?? triage.category,
        triagedAt: triage.at,
        waited,
        target,
        overdue: Math.max(0, waited - target),
        escalation,
        escalationReason: escalation && escalationReason(rules, escalation, waited),
      },
    });
  }

  waiting.sort(
    (a, b) =>
      a.entry.effectiveCategory - b.entry.effectiveCategory ||
      a.entry.triagedAt - b.entry.triagedAt ||
      a.arrivedAt - b.arrivedAt ||
      (a.entry.patientId < b.entry.patientId ? -1 : 1),
  );
  return waiting.map(({ entry }, index) => ({ ...entry, position: index + 1 }));
}
