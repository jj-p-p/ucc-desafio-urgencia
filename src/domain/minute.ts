import { compareEvents, TRANSITIONS } from './stages.ts';
import type { ClinicalEvent } from './types.ts';

/**
 * Intenta en orden canónico los eventos de un minuto y vuelve a intentar los rechazados mientras
 * alguno avance: un alta y una llegada del mismo minuto valen ambas, aunque la llegada se ordene
 * antes. Devuelve los que quedan rechazados, en el mismo orden.
 *
 * Intentarlos todos en cada vuelta detendría el servicio con muchas visitas en un minuto. Basta uno
 * por etapa: después de la primera vuelta solo avanza quien acaba de salir, y para salir otra vez
 * necesita la visita completa. Así cada evento se intenta dos veces como máximo.
 */
export function settleMinute(
  events: readonly ClinicalEvent[],
  attempt: (event: ClinicalEvent, isRetry: boolean) => boolean,
): readonly ClinicalEvent[] {
  const refused = new Set(events);
  /** Devuelve a quienes salieron en esta vuelta. */
  const tryRound = (round: readonly ClinicalEvent[], isRetry: boolean): Set<string> => {
    const left = new Set<string>();
    for (const event of round) {
      if (!attempt(event, isRetry)) continue;
      refused.delete(event);
      if (TRANSITIONS[event.kind].from === 'in_care') left.add(event.patientId);
    }
    return left;
  };

  let left = tryRound(events, false);
  const queues = Map.groupBy(
    [...refused].filter(({ patientId }) => left.has(patientId)),
    ({ patientId, kind }) => `${patientId}:${TRANSITIONS[kind].from}`,
  );
  for (let visit = 0; left.size > 0; visit += 1) {
    const round = [...queues.values()].flatMap((queue) => queue[visit] ?? []);
    left = tryRound(round.sort(compareEvents), true);
  }
  return [...refused];
}
