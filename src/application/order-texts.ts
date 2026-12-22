import type { ClinicalEvent, Episode, Minute } from '../domain/types.ts';
import { factText, timeText, whereText } from './texts.ts';

/** Por qué una orden del tablero no cambió nada, y qué hacer. */

const refused = (event: ClinicalEvent) => `No se registró ${factText(event)} de ${event.patientId}`;

export function futureText(event: ClinicalEvent, clock: Minute): string {
  return `${refused(event)}: la hora enviada, ${timeText(event.at, clock)}, es posterior a la del turno, ${timeText(clock, clock)}. Revisa la hora y regístralo otra vez.`;
}

export function endedText(event: ClinicalEvent, endedAt: string): string {
  return `${refused(event)}: el turno terminó a las ${endedAt}. Si ocurrió antes, regístralo con su hora. Si es de ahora, extiende el turno.`;
}

/** `visit` es la vigente. */
export function earlierText(
  event: ClinicalEvent,
  latest: Minute,
  visit: Episode | null,
  now: Minute,
): string {
  const { patientId, at } = event;
  return `${refused(event)} a las ${timeText(at, now)}: lo último registrado es de las ${timeText(latest, now)}. ${whereText(patientId, visit, now)} Revisa la hora o corrige primero ese registro.`;
}

export function displacesText(event: ClinicalEvent, visit: Episode | null, now: Minute): string {
  return `${refused(event)}: con esa hora dejaría de contar otro registro suyo. ${whereText(event.patientId, visit, now)} Revisa la hora o corrige primero ese registro.`;
}

export function changedText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se registró nada: los datos de ${patientId} cambiaron. ${whereText(patientId, visit, now)}`;
}

export function notInCareText(patientId: string, visit: Episode, now: Minute): string {
  return `No se registró nada: ${whereText(patientId, visit, now)}`;
}

/** Para la bitácora. */
export function stayText(patientId: string, box: string): string {
  return `${patientId} sigue en ${box}: lo confirmó una persona.`;
}

export function stayAfterEndText(patientId: string, box: string, endedAt: string): string {
  return `No se registró que ${patientId} sigue en ${box}: el turno terminó a las ${endedAt}. Extiende el turno para seguir registrando.`;
}

export function unknownPersonText(patientId: string): string {
  return `${patientId} no está en este turno. Revisa el código; si llegó, registra su llegada.`;
}

export function alreadyInCareText(
  patientId: string,
  { box, at }: NonNullable<Episode['careStart']>,
  now: Minute,
  advice: 'box' | 'time' | null,
): string {
  const refused = `${patientId} ya pasó a ${box} a las ${timeText(at, now)}. No se cambió nada.`;
  // Solo se puede arreglar aquí lo que se registró aquí.
  if (advice === null) return refused;
  return advice === 'box'
    ? `${refused} Si el box es otro, usa Corregir.`
    : `${refused} Si la hora está mal, anula ese paso y regístralo con la correcta.`;
}

/** `occupants` nunca viene vacía. */
export function boxInUseText(
  event: ClinicalEvent,
  occupants: readonly Episode[],
  canShare: boolean,
  now: Minute,
): string {
  const [verb, exit] = occupants.length === 1 ? ['está', 'salió'] : ['están', 'salieron'];
  const who = occupants
    .map(
      ({ patientId, careStart }) => `${patientId} desde las ${timeText(careStart?.at ?? now, now)}`,
    )
    .join(' y ');
  const advice = canShare
    ? `Si ya ${exit}, registra primero su salida. Si no hay otro box, puedes compartirlo.`
    : `Si ya ${exit}, registra primero su salida. Si no, elige otro box.`;
  return `${refused(event)}: ahí ${verb} ${who}. ${advice}`;
}

export function alreadyLeftText(patientId: string, closedAt: Minute, now: Minute): string {
  return `No se registró la salida de ${patientId}: ya hay una a las ${timeText(closedAt, now)}. Si esa está mal, corrígela primero. Si volvió, registra su llegada.`;
}

export function alreadyTriagedText(patientId: string, category: number): string {
  return `${patientId} ya tiene triage C${category}. No se cambió nada. Si empeoró o se anotó mal, usa Cambiar categoría.`;
}
