import type { ClinicalEvent } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { refuseIfAhead } from './live-turn.ts';
import { originOf } from './origin.ts';
import { factText } from './texts.ts';

/**
 * Lo que envía otro sistema. Devuelve por qué no se puede ni guardar, o null si se puede recibir:
 * lo que las reglas rechazan sí se guarda, con su motivo.
 */
export function refuseExternal(draft: TurnDraft, event: ClinicalEvent): string | null {
  // El origen de cada registro se deduce de su código: nadie de afuera puede usar uno del tablero.
  if (originOf(event.id) !== 'sistema') {
    return `No se registró ${factText(event)} de ${event.patientId}: los códigos que empiezan con tablero- o SIM- están reservados. Envíalo con otro código.`;
  }
  return refuseIfAhead(draft, event);
}
