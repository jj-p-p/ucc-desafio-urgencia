import { engine } from '../domain/engine.ts';
import type { ClinicalEvent, IngestResult, Minute } from '../domain/types.ts';
import { keepPace } from './clock.ts';
import type { TurnDraft } from './draft.ts';
import { recordEvent, settleFacts } from './event-record.ts';
import { refuseWithoutRoom } from './room.ts';
import { nextSimulatedStep } from './simulated-care.ts';
import { isSimulated } from './simulated-turn.ts';
import { isStuck } from './stops.ts';
import type { TurnState } from './turn-state.ts';

/** Único camino que mueve el reloj de un turno: a mano, a su ritmo o por un evento adelantado. */

/**
 * Avanza el reloj hasta `target`, si está por delante, y procesa lo que corresponda hasta ahí. En un
 * turno simulado se queda en el primer minuto en que `shouldStop` lo pida.
 */
export function advanceClock(
  draft: TurnDraft,
  target: Minute,
  shouldStop: (state: TurnState) => boolean = () => false,
): void {
  const from = draft.clock;
  moveTo(draft, target, shouldStop);
  settleFacts(draft);
  reachAccepted(draft);
  keepPace(draft, from);
}

/**
 * Lleva el reloj hasta `target` y entrega lo pendiente. En un turno simulado pasa por cada minuto:
 * así ocurre lo mismo de una vez, minuto a minuto o tras un reinicio. Si algo de la simulación no
 * cabe, se queda en ese minuto.
 */
export function moveTo(
  draft: TurnDraft,
  target: Minute,
  shouldStop: (state: TurnState) => boolean = () => false,
): void {
  if (!isSimulated(draft.state.turn)) {
    deliverScript(draft, target);
    draft.updateTurn({ clock: Math.max(draft.clock, target) });
    return;
  }
  deliverScript(draft, draft.clock);
  while (draft.clock < target && !isStuck(draft.state, draft.script) && !shouldStop(draft.state)) {
    draft.updateTurn({ clock: draft.clock + 1 });
    deliverScript(draft, draft.clock);
    settleFacts(draft);
    simulateCare(draft);
  }
}

function simulateCare(draft: TurnDraft): void {
  const skipped = new Set<string>();
  for (;;) {
    const event = nextSimulatedStep(draft.state, skipped);
    if (!event) return;
    const result = engine.ingest(draft.state.projection, event);
    if (fits(draft, event, result)) recordEvent(draft, event, result);
    else skipped.add(event.patientId);
  }
}

/** Un rechazado con hora futura que ahora se acepta también adelanta el reloj, hasta su hora. */
export function reachAccepted(draft: TurnDraft): void {
  for (;;) {
    const { events, rejections } = draft.state.projection;
    const latest = events.findLast(({ id }) => !rejections.has(id));
    if (!latest || latest.at <= draft.clock) return;
    const from = draft.clock;
    moveTo(draft, latest.at);
    settleFacts(draft);
    if (draft.clock === from) return;
  }
}

function deliverScript(draft: TurnDraft, until: Minute): void {
  for (;;) {
    const { scriptPosition } = draft.state.turn;
    const event = draft.script[scriptPosition];
    if (!event || event.at > until) return;
    draft.updateTurn({
      scriptPosition: scriptPosition + 1,
      clock: Math.max(draft.clock, event.at),
    });
    const result = engine.ingest(draft.state.projection, event);
    if (isSimulated(draft.state.turn) && !fits(draft, event, result)) continue;
    recordEvent(draft, event, result);
  }
}

/**
 * La simulación no insiste: si alguien ya registró ese paso, si no contaría o si no cabe otra
 * persona, sigue de largo. En la jornada de ejemplo, en cambio, se guarda también lo rechazado.
 */
function fits(draft: TurnDraft, event: ClinicalEvent, { outcome }: IngestResult): boolean {
  return outcome === 'accepted' && refuseWithoutRoom(draft, event) === null;
}
