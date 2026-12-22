import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Episode, Minute } from '../domain/types.ts';

/** Frases que leen las personas, en el tablero y en la bitácora. */

export const FULL_TURN_TEXT = 'El turno llegó a su tope de eventos y no admite más.';

const MINUTES_PER_DAY = 1_440;

/** La hora sola si es del mismo día que `reference`; si no, también la fecha. */
export function timeText(at: Minute, reference: Minute): string {
  const isSameDay = Math.floor(at / MINUTES_PER_DAY) === Math.floor(reference / MINUTES_PER_DAY);
  return isSameDay ? parser.formatTime(at).slice(-5) : dateTimeText(at);
}

/** Siempre con la fecha: 12 horas después puede ser otro día. */
export function dateTimeText(at: Minute): string {
  const [date = '', time = ''] = parser.formatTime(at).split('T');
  const [, month, day] = date.split('-');
  return `${time} del ${day}-${month}`;
}

/** `{hecho}` en las frases: «No se registró el triage C2 de PAC-204». */
export function factText(event: ClinicalEvent): string {
  switch (event.kind) {
    case 'arrival':
      return 'la llegada';
    case 'triage':
      return `el triage C${event.category}`;
    case 'care_start':
      return `el paso a ${event.box}`;
    case 'discharge':
      return 'el alta';
    case 'hospitalization':
      return 'la hospitalización';
  }
}

/** Dónde está la persona ahora. Depende del momento, así que no se guarda. */
export function whereText(patientId: string, visit: Episode | null, now: Minute): string {
  if (!visit) return `No figura una llegada de ${patientId}.`;
  const { stage, careStart, closedAt } = visit;
  if (closedAt !== null) return `${patientId} ya salió a las ${timeText(closedAt, now)}.`;
  if (careStart) {
    return `${patientId} figura en atención en ${careStart.box} desde las ${timeText(careStart.at, now)}.`;
  }
  return stage === 'arrived' ? `${patientId} espera triage.` : `${patientId} está en la cola.`;
}

export function transitionText(event: ClinicalEvent): string {
  switch (event.kind) {
    case 'arrival':
      return `${event.patientId} llegó (${event.id}).`;
    case 'triage':
      return `Triage C${event.category} de ${event.patientId} (${event.id}).`;
    case 'care_start':
      return `Empezó la atención de ${event.patientId} en ${event.box} (${event.id}).`;
    case 'discharge':
      return `Alta de ${event.patientId} (${event.id}).`;
    case 'hospitalization':
      return `Hospitalización de ${event.patientId} (${event.id}).`;
  }
}

export function overdueText(patientId: string, category: number, target: number): string {
  return target === 0
    ? `${patientId} sigue esperando en C${category}, que es de atención inmediata.`
    : `${patientId} superó los ${target} min de espera de C${category}.`;
}
