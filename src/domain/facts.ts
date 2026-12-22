import { TRANSITIONS } from './stages.ts';
import type { Episode, Fact, Minute, Projection, Rules } from './types.ts';
import { escalationOf, escalationReason, waitedSinceTriage } from './waiting.ts';

export function factsAt(projection: Projection, at: Minute): readonly Fact[] {
  const { rules, events, rejections, annulled, episodes, saturationAlerts } = projection;
  const facts: Fact[] = [];

  for (const { id, kind, at: eventAt, patientId } of events) {
    if (annulled.has(id)) continue;
    const base = { at: eventAt, patientId, eventId: id };
    const reason = rejections.get(id);
    if (reason) {
      facts.push({ type: 'rejection', key: `rejection:${id}:${reason}`, ...base, reason });
    } else if (eventAt <= at) {
      facts.push({ type: 'transition', key: `transition:${id}`, ...base, ...TRANSITIONS[kind] });
    }
  }
  for (const episode of [...episodes.values()].flat()) {
    facts.push(...waitingFacts(rules, episode, at));
  }
  for (const alert of saturationAlerts) {
    if (alert.at <= at) facts.push({ type: 'saturation', key: `saturation:${alert.at}`, ...alert });
  }

  return facts.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
}

/** Tiempo excedido y escalamiento, con la hora en que ocurrieron y no la de la consulta. */
function waitingFacts(rules: Rules, episode: Episode, at: Minute): Fact[] {
  const { patientId, triage } = episode;
  if (!triage) return [];
  const facts: Fact[] = [];

  const target = rules.targets[triage.category];
  if (waitedSinceTriage(episode, triage.at, at) > target) {
    facts.push({
      type: 'overdue',
      key: `overdue:${triage.eventId}`,
      at: triage.at + target + 1,
      patientId,
      category: triage.category,
      target,
    });
  }

  const escalation = escalationOf(rules, episode, at);
  if (escalation) {
    const { from, to, crossedAt } = escalation;
    facts.push({
      type: 'escalation',
      key: `escalation:${triage.eventId}`,
      at: crossedAt,
      patientId,
      from,
      to,
      reason: escalationReason(rules, escalation, crossedAt - triage.at),
    });
  }
  return facts;
}
