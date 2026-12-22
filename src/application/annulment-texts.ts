import type { Origin } from '../contract.ts';
import type { ClinicalEvent, Episode, Minute } from '../domain/types.ts';
import { factText, timeText, whereText } from './texts.ts';

/** Anular un registro: qué queda en el historial y por qué a veces no se puede. */

export function annulledText(event: ClinicalEvent, isWaitingAgain: boolean, now: Minute): string {
  const { patientId, at } = event;
  return event.kind === 'care_start' && isWaitingAgain
    ? `${patientId} volvió a la cola a las ${timeText(now, now)}, con toda su espera: se anuló su paso a ${event.box}.`
    : `Se anuló ${factText(event)} de ${patientId}, de las ${timeText(at, now)}.`;
}

export function annulledWorseningText({ patientId, at }: ClinicalEvent, now: Minute): string {
  return `Se anuló que ${patientId} empeoró a las ${timeText(at, now)}.`;
}

/** Los dos son del mismo paso, a la misma hora. */
export function correctedText(before: ClinicalEvent, after: ClinicalEvent, now: Minute): string {
  const when = `de ${before.patientId}, de las ${timeText(before.at, now)}`;
  return `Se corrigió ${factText(before)} ${when}: es ${factText(after)}.`;
}

export const UNKNOWN_RECORD_TEXT =
  'No se cambió nada: ese registro ya no figura en el turno. Actualiza la página.';

/** `origin` es quien lo informó; la jornada de ejemplo va con la simulación. */
export function notFromBoardText(patientId: string, origin: Exclude<Origin, 'tablero'>): string {
  return origin === 'simulacion'
    ? `No se anuló nada: ese registro de ${patientId} es de la jornada o de la simulación. Usa Anular solo en lo que registraste aquí.`
    : `No se anuló nada: ese registro de ${patientId} lo informó otro sistema. Corrígelo en ese sistema.`;
}

export function laterRecordText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se anuló nada: ${patientId} tiene un registro posterior. ${whereText(patientId, visit, now)} Revisa primero ese.`;
}

export function alreadyAnnulledText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se anuló nada: ese registro de ${patientId} ya se había anulado o corregido. ${whereText(patientId, visit, now)} Abre ${patientId} si falta corregir algo.`;
}

export function outdatedCorrectionText(
  patientId: string,
  visit: Episode | null,
  now: Minute,
): string {
  return `No se corrigió nada: los datos de ${patientId} cambiaron. ${whereText(patientId, visit, now)} Abre ${patientId} antes de seguir.`;
}

/** `origin` es quien lo informó; la jornada de ejemplo va con la simulación. */
export function foreignCorrectionText(
  { kind, patientId }: ClinicalEvent,
  origin: Exclude<Origin, 'tablero'>,
): string {
  const advice = kind === 'triage' ? '; si empeoró, usa Cambiar categoría' : '';
  if (origin === 'simulacion') {
    return `No se corrigió nada: ese registro de ${patientId} es de la jornada o de la simulación. Aquí se corrige solo lo que registraste en este tablero${advice}.`;
  }
  return `No se corrigió nada: ese registro de ${patientId} no se hizo en este tablero. Corrígelo donde se registró${advice}.`;
}

export function requestedBoxText(patientId: string): string {
  return `No se anuló el triage de ${patientId}: ya tiene box pedido. Sigue en la cola. Si la categoría está mal o el triage era de otra persona, haz el triage de ${patientId} y usa Cambiar categoría.`;
}
