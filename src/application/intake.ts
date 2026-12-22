import type { EventReceipt } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { moveTo, reachAccepted } from './advance.ts';
import { keepPace } from './clock.ts';
import type { TurnDraft } from './draft.ts';
import { recordEvent } from './event-record.ts';

/**
 * Recibe un evento externo. Solo si se acepta contra lo ya recibido adelanta el reloj, y antes
 * ocurre todo lo pendiente hasta su hora. Eso puede contradecirlo: por eso se vuelve a evaluar.
 */
export function receiveEvent(draft: TurnDraft, event: ClinicalEvent): EventReceipt {
  const { projection } = draft.state;
  const from = draft.clock;
  let result = engine.ingest(projection, event);
  if (result.outcome === 'accepted' && event.at > draft.clock) {
    moveTo(draft, event.at);
    if (draft.state.projection !== projection) {
      result = engine.ingest(draft.state.projection, event);
    }
  }
  const receipt = recordEvent(draft, event, result);
  reachAccepted(draft);
  keepPace(draft, from);
  return receipt;
}
