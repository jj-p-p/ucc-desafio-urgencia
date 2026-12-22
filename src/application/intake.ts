import type { EventReceipt } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { ClinicalEvent, IngestResult, Minute } from '../domain/types.ts';
import { settleCareStarts } from './assignments.ts';
import { keepPace } from './clock.ts';
import type { TurnDraft } from './draft.ts';
import { recordFacts } from './journal.ts';
import { LIMITS } from './limits.ts';
import { conflictReason, isReusedCode } from './refusals.ts';
import { NOT_RECORDED } from './turn-state.ts';
import { receiptOf } from './views.ts';

/**
 * Si el turno todavía puede guardar este evento. La jornada de ejemplo pendiente tiene su lugar
 * reservado: nada que llegue de afuera puede dejarla a medias.
 */
export function hasRoomFor({ state, script }: TurnDraft, event: ClinicalEvent): boolean {
  const { projection, receipts, turn } = state;
  const reserved = script.length - turn.scriptPosition;
  if (receipts.length + reserved >= LIMITS.maxReceiptsPerTurn) return false;
  return (
    projection.events.length + reserved < LIMITS.maxEventsPerTurn ||
    projection.events.some(({ id }) => id === event.id)
  );
}

/**
 * Recibe un evento externo. Solo si se acepta contra lo ya recibido adelanta el reloj, y antes
 * entrega lo pendiente de la jornada hasta su hora. Eso puede contradecirlo: por eso se vuelve a
 * evaluar.
 */
export function receiveEvent(draft: TurnDraft, event: ClinicalEvent): EventReceipt {
  const { projection } = draft.state;
  const from = draft.clock;
  let result = engine.ingest(projection, event);
  if (result.outcome === 'accepted' && event.at > draft.clock) {
    deliverScript(draft, event.at);
    draft.updateTurn({ clock: event.at });
    if (draft.state.projection !== projection) {
      result = engine.ingest(draft.state.projection, event);
    }
  }
  const receipt = record(draft, event, result);
  reachAccepted(draft);
  keepPace(draft, from);
  return receipt;
}

/** Avanza el reloj hasta `target`, si está por delante, y procesa lo que corresponda hasta ahí. */
export function advanceClock(draft: TurnDraft, target: Minute): void {
  const from = draft.clock;
  moveTo(draft, target);
  reachAccepted(draft);
  keepPace(draft, from);
}

function moveTo(draft: TurnDraft, target: Minute): void {
  deliverScript(draft, target);
  draft.updateTurn({ clock: Math.max(draft.clock, target) });
  recordFacts(draft);
  settleCareStarts(draft);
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
    record(draft, event, engine.ingest(draft.state.projection, event));
  }
}

/** Un rechazado con hora futura que ahora se acepta también adelanta el reloj, hasta su hora. */
function reachAccepted(draft: TurnDraft): void {
  for (;;) {
    const { events, rejections } = draft.state.projection;
    const latest = events.findLast(({ id }) => !rejections.has(id));
    if (!latest || latest.at <= draft.clock) return;
    moveTo(draft, latest.at);
  }
}

function record(draft: TurnDraft, event: ClinicalEvent, result: IngestResult): EventReceipt {
  const receipt = receiptOf(event, result, draft.clock);
  draft.addReceipt(event, receipt);
  if (result.conflict) {
    const { projection } = draft.state;
    const isLost = isReusedCode(
      event,
      projection.events.find(({ id }) => id === event.id),
    );
    draft.log({
      type: 'evento_en_conflicto',
      patientId: event.patientId,
      to: isLost ? NOT_RECORDED : null,
      detail: conflictReason(event, projection),
    });
  }
  if (result.outcome !== 'duplicate') {
    draft.update({ projection: result.projection });
    recordFacts(draft);
    settleCareStarts(draft);
  }
  return receipt;
}
