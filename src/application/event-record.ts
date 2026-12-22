import type { EventReceipt } from '../contract.ts';
import type { ClinicalEvent, IngestResult } from '../domain/types.ts';
import { settleCareStarts } from './assignments.ts';
import type { TurnDraft } from './draft.ts';
import { recordFacts } from './journal.ts';
import { conflictReason, isReusedCode } from './refusals.ts';
import { NOT_RECORDED } from './turn-state.ts';
import { receiptOf } from './views.ts';

/** Guarda un evento ya evaluado, con lo que cambió por él. */
export function recordEvent(
  draft: TurnDraft,
  event: ClinicalEvent,
  result: IngestResult,
): EventReceipt {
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
    settleFacts(draft);
  }
  return receipt;
}

/** Anota lo que cambió con la hora o con los eventos, y cierra las solicitudes de quienes pasaron. */
export function settleFacts(draft: TurnDraft): void {
  recordFacts(draft);
  settleCareStarts(draft);
}
