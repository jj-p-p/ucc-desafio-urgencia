import type { ClinicalEvent, Episode, Minute } from '../domain/types.ts';
import { timeText } from './texts.ts';

/** Alguien empeoró mientras esperaba, o no se pudo registrar que empeoró. */

type Triage = Extract<ClinicalEvent, { kind: 'triage' }>;
type Known = { readonly at: Minute; readonly category: number };

/** Para el historial: qué se informó, sin decir que su lugar cambió. */
export function worsenedText({ patientId, at, category }: Triage, now: Minute): string {
  return `${patientId} empeoró a las ${timeText(at, now)}: ahora sería C${category}. Su lugar en la cola no cambió.`;
}

const refused = (patientId: string) => `No se registró que ${patientId} empeoró`;

/** `visit` no está en la cola: espera triage, está en atención o ya salió. */
export function notWaitingText({ patientId, careStart, closedAt }: Episode, now: Minute): string {
  if (closedAt !== null) {
    return `${refused(patientId)}: ya salió a las ${timeText(closedAt, now)}. Si volvió, registra su llegada.`;
  }
  return careStart
    ? `${refused(patientId)}: figura en atención en ${careStart.box} desde las ${timeText(careStart.at, now)}. Avisa ahora al equipo de ese box.`
    : `${refused(patientId)}: todavía no tiene triage. Registra su triage ahora.`;
}

export function notMoreUrgentText({ patientId, category }: Triage, triage: Known): string {
  return `${refused(patientId)}: C${category} no es más urgente que su triage, C${triage.category}. Sigue en la cola. Si el triage se anotó mal, usa Cambiar categoría.`;
}

/** Con el mismo minuto no se sabe cuál fue primero. */
export function sameMinuteText({ patientId }: Triage, triage: Known, now: Minute): string {
  return `${refused(patientId)}: su triage C${triage.category} también es de las ${timeText(triage.at, now)}. Sigue en la cola. Si empeoró, avisa al equipo y elige un box ahora. Si se anotó mal, usa Cambiar categoría.`;
}

export function alreadyWorseText({ patientId }: Triage, worst: Known, now: Minute): string {
  return `No se cambió nada: ya figura que ${patientId} empeoró a las ${timeText(worst.at, now)} y ahora sería C${worst.category}. Sigue en la cola. Avisa al equipo y elige un box.`;
}

export function worsenedAfterEndText({ patientId }: Triage, endedAt: string): string {
  return `${refused(patientId)}: el turno terminó a las ${endedAt}. Avisa ahora al equipo, extiende el turno y regístralo.`;
}
