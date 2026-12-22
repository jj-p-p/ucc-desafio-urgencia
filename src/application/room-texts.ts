import type { ClinicalEvent } from '../domain/types.ts';
import { factText } from './texts.ts';

/** Por qué algo no cabe en el turno, y dónde registrarlo. */

export function fullTurnText(event: ClinicalEvent | null): string {
  const refused = event ? `No se registró ${factText(event)} de ${event.patientId}. ` : '';
  return `${refused}Este turno llegó a su tope de registros: aquí ya no se guarda nada más. La cola sigue a la vista. Registra en un turno nuevo lo que ocurra desde ahora.`;
}

export function noArrivalsText(patientId: string): string {
  return `No se registró la llegada de ${patientId}: este turno ya no puede guardar más llegadas. Regístrala en un turno nuevo, con su hora de llegada. El triage, el paso a box y la salida de quienes ya están se siguen registrando aquí.`;
}

export function noChangesText(patientId: string): string {
  return `No se registró este cambio de ${patientId}: a este turno le quedan pocos registros, reservados para triage, pasos a box y salidas. Díselo al equipo: aquí no queda escrito.`;
}
