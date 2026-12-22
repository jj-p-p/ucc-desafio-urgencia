import type { Minute } from '../domain/types.ts';
import { dateTimeText, timeText } from './texts.ts';

/** Cómo termina, sigue y se extiende un turno. */

export interface PeopleLeft {
  readonly queued: number;
  readonly untriaged: number;
  readonly inCare: number;
  readonly withoutBox: number;
}

/** Para el historial. */
export function turnEndedText(
  endedAt: string,
  { queued, untriaged, inCare, withoutBox }: PeopleLeft,
): string {
  return `El turno terminó a las ${endedAt}. En la cola: ${queued}. Esperando triage: ${untriaged}. En atención: ${inCare}. Solicitudes sin box: ${withoutBox}.`;
}

/** Para el historial. */
export function scriptEndedText(endedAt: string): string {
  return `Reloj en pausa: la jornada de ejemplo terminó a las ${endedAt}.`;
}

/** Para el historial. */
export const IDLE_TEXT = 'Reloj en pausa: hace 1 h que nadie pasa a un box.';

/** Para el historial. */
export const NO_ROOM_TEXT =
  'Reloj en pausa: el turno llegó a su tope de registros y la simulación no puede seguir.';

export function endedClockText(endedAt: string): string {
  return `El turno terminó a las ${endedAt}. Extiéndelo para reproducir.`;
}

export function backwardsText(now: string): string {
  return `La hora del turno ya es ${now} y no retrocede. Elige una posterior.`;
}

export function beyondEndText(end: Minute): string {
  return `Termina a las ${dateTimeText(end)}. Elige una hora anterior o extiende el turno.`;
}

export function extendedText(end: Minute): string {
  return `Se extendió el turno 12 horas, hasta las ${dateTimeText(end)}.`;
}

export function selfExtendedText(end: Minute, times: number): string {
  const by = times === 1 ? ' 12 horas' : '';
  return `El turno se extendió solo${by}, hasta las ${dateTimeText(end)}.`;
}

export function jumpText(from: Minute, to: Minute): string {
  return `La hora pasó de ${timeText(from, to)} a ${timeText(to, to)}, la hora real. Las esperas cuentan ese tiempo.`;
}

export function futureTimeText(now: string): string {
  return `Esa hora todavía no llega. Elige una anterior a las ${now}.`;
}

export const STALE_END_TEXT =
  'No se extendió el turno: esta pantalla no tenía al día su hora de término. Actualiza la página y revisa hasta cuándo sigue.';

export function selfExtendingText(end: Minute): string {
  return `Este turno se extiende solo: no hace falta hacerlo. Por ahora llega hasta las ${dateTimeText(end)}.`;
}

export function tooManyExtensionsText(times: number, end: Minute): string {
  return `No se extendió el turno: ya se extendió ${times} veces, que es el máximo. Termina a las ${dateTimeText(end)}. Lo que ocurra después, regístralo en un turno nuevo.`;
}

export function extensionFailedText(end: Minute): string {
  return `No se extendió el turno: algo falló en la aplicación. El fin sigue a las ${dateTimeText(end)}. Intenta otra vez.`;
}
