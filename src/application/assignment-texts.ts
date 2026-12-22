import type { AttemptResult } from '../contract.ts';
import type { AssignmentState, Episode, Minute } from '../domain/types.ts';
import { whereText } from './texts.ts';

/** Qué pasa con cada solicitud de box y qué hacer mientras tanto. */

/** `endedAt` es la hora en que terminó el turno, o null si sigue: después nada se repite solo. */
export function assignmentText(
  state: AssignmentState,
  patientId: string,
  endedAt: string | null,
): string {
  switch (state.status) {
    case 'requesting':
      if (endedAt !== null) return lastAnswerText(patientId);
      return state.pendingSince === null
        ? `Se pidió box para ${patientId}.`
        : pendingText(patientId, endedAt);
    case 'pending':
      return pendingText(patientId, endedAt);
    case 'assigned':
      return endedAt === null
        ? `El sistema de camas asignó ${state.box} a ${patientId}.`
        : `El sistema de camas asignó ${state.box} a ${patientId}, pero falta registrar su paso. Si pasó antes del fin, regístralo con su hora. Si no, extiende el turno: su box se conserva.`;
    case 'needs_review':
      return endedAt === null
        ? `El sistema de camas rechazó la solicitud de ${patientId}. Sigue en la cola: elige el box a mano.`
        : `${patientId} quedó sin box confirmado: el turno terminó a las ${endedAt}. Extiéndelo y elige el box a mano.`;
    case 'superseded':
      return `${patientId} pasó a ${state.usedBox} sin box confirmado por el sistema de camas.`;
    case 'closed':
      if (state.box === null) {
        return `Solicitud de ${patientId} cerrada: no quedó un box a su nombre.`;
      }
      return state.usedBox === undefined
        ? `Solicitud de ${patientId} cerrada: pasó a ${state.box}.`
        : `Solicitud de ${patientId} cerrada: pasó a ${state.usedBox}, y ${state.box} quedó sin uso.`;
  }
}

function pendingText(patientId: string, endedAt: string | null): string {
  return endedAt === null
    ? `El sistema de camas no contestó. ${patientId} queda pendiente de box, mantiene su lugar y la solicitud se repite sola. Puedes elegir el box a mano sin esperar.`
    : `El sistema de camas no contestó la solicitud de ${patientId} y ya no se repite: el turno terminó a las ${endedAt}. Extiende el turno y la solicitud se retoma sola.`;
}

function lastAnswerText(patientId: string): string {
  return `Se pidió box para ${patientId} antes del fin del turno. Espera unos segundos: falta la última respuesta del sistema de camas.`;
}

export function notInQueueText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se pidió box para ${patientId}: solo se pide para quien está en la cola. ${whereText(patientId, visit, now)}`;
}

export function nothingToReviewText(patientId: string): string {
  return `No se marcó nada: la solicitud de ${patientId} no tiene un box por revisar.`;
}

const ATTEMPT_TEXT: Readonly<Record<AttemptResult, string>> = {
  asignado: 'box asignado',
  no_disponible: 'sistema no disponible',
  tiempo_agotado: 'sin respuesta a tiempo',
  error_de_red: 'error de red',
  respuesta_invalida: 'respuesta inválida',
  rechazado: 'solicitud rechazada',
  interrumpido: 'interrumpido',
};

export function attemptText(round: number, attempt: number, result: AttemptResult): string {
  return `Ronda ${round}, intento ${attempt}: ${ATTEMPT_TEXT[result]}.`;
}
