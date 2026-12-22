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
        ? `Camas asignó ${state.box} a ${patientId}.`
        : `Camas asignó ${state.box} a ${patientId}, pero no figura su paso. Si pasó antes del fin, regístralo con su hora. Si no, extiende el turno: su box se conserva.`;
    case 'needs_review':
      return endedAt === null
        ? `Camas rechazó la solicitud de ${patientId}. Sigue en la cola: elige el box a mano.`
        : `${patientId} quedó sin box confirmado: el turno terminó a las ${endedAt}. Extiéndelo y elige el box a mano.`;
    case 'superseded':
      return `${patientId} pasó a ${state.usedBox} sin box confirmado. Si camas asignó otro a su nombre, aparecerá un aviso.`;
    case 'orphaned':
      return `${state.box} sigue a nombre de ${patientId} en camas, pero ${patientId} pasó a ${state.usedBox}.`;
    case 'closed':
      if (state.box === null) {
        return `Solicitud de ${patientId} cerrada: no quedó un box a su nombre.`;
      }
      return state.usedBox === undefined
        ? `Solicitud de ${patientId} cerrada: pasó a ${state.box}.`
        : `Solicitud de ${patientId} cerrada: pasó a ${state.usedBox}. ${state.box} se marcó como revisado.`;
  }
}

function pendingText(patientId: string, endedAt: string | null): string {
  return endedAt === null
    ? `Camas no contestó. ${patientId} queda pendiente de box, mantiene su lugar y la solicitud se repite sola. Puedes elegir el box a mano sin esperar.`
    : `Camas no contestó la solicitud de ${patientId} y ya no se repite: el turno terminó a las ${endedAt}. Extiende el turno y la solicitud se retoma sola.`;
}

function lastAnswerText(patientId: string): string {
  return `Se pidió box para ${patientId} antes del fin del turno. Espera unos segundos: falta la última respuesta de camas.`;
}

/**
 * Qué hacer con un box sin uso, según quién figura ahora en él. Nadie sabe si está libre, y el
 * sistema de camas no ofrece cómo liberarlo.
 */
export function unusedBoxText(
  state: Extract<AssignmentState, { status: 'orphaned' }>,
  patientId: string,
  inside: readonly string[],
): string {
  const [first, ...others] = inside;
  const fact = assignmentText(state, patientId, null);
  if (!first) return `${fact} Nadie figura ahí. Ve a verlo y márcalo como revisado.`;
  const who = others.length === 0 ? `figura ${first}` : `figuran ${first} y ${others.length} más`;
  return `${fact} Ahí ${who} en atención: no pases a nadie más sin revisar.`;
}

export function notInQueueText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se pidió box para ${patientId}: solo se pide para quien está en la cola. ${whereText(patientId, visit, now)} Abre ${patientId} antes de seguir.`;
}

export function nothingToReviewText(patientId: string): string {
  return `No se marcó nada: la solicitud de ${patientId} no tiene un box por revisar. Abre ${patientId} para ver cómo quedó.`;
}

/** Volver a pedirlo daría el mismo box, que ya se revisó. */
export function reviewedBoxText(patientId: string, box: string | null): string {
  return `No se pidió box para ${patientId}: camas daría otra vez ${box}, que ya se marcó como revisado. Sigue en la cola: elige el box a mano.`;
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
