import type { AttemptResult } from '../contract.ts';
import { parser } from '../domain/parse.ts';
import type { AssignmentState, ClinicalEvent, Episode, Minute } from '../domain/types.ts';

/** Frases que leen las personas, en el tablero y en la bitácora. */

export const FULL_TURN_TEXT = 'El turno llegó a su tope de eventos y no admite más.';

const MINUTES_PER_DAY = 1_440;

/** La hora sola si es del mismo día que `reference`; si no, también la fecha. */
export function timeText(at: Minute, reference: Minute): string {
  const [date = '', time = ''] = parser.formatTime(at).split('T');
  const isSameDay = Math.floor(at / MINUTES_PER_DAY) === Math.floor(reference / MINUTES_PER_DAY);
  const [, month, day] = date.split('-');
  return isSameDay ? time : `${time} del ${day}-${month}`;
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

export function assignmentText(state: AssignmentState, patientId: string, key: string): string {
  switch (state.status) {
    case 'requesting':
      return `Se pidió box para ${patientId}, con la clave ${key}.`;
    case 'pending':
      return `Sin respuesta del sistema de camas. ${patientId} mantiene su lugar en la cola y seguimos intentando.`;
    case 'assigned':
      return `${state.box} asignado a ${patientId}.`;
    case 'needs_review':
      return `El sistema de camas no resuelve la solicitud de ${patientId}. Revísala y vuelve a pedir box.`;
    case 'superseded':
      return `La atención de ${patientId} empezó en ${state.usedBox} sin box confirmado. Falta saber si quedó uno reservado.`;
    case 'orphaned':
      return `${state.box} sigue a nombre de ${patientId} en camas, pero ${patientId} pasó a ${state.usedBox}.`;
    case 'closed':
      return state.box === null
        ? `Solicitud de ${patientId} cerrada: no quedó un box reservado.`
        : `Solicitud de ${patientId} cerrada, con ${state.box}.`;
  }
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
  const fact = assignmentText(state, patientId, '');
  if (!first) return `${fact} Nadie figura ahí. Ve a verlo y márcalo como revisado.`;
  const who = others.length === 0 ? `figura ${first}` : `figuran ${first} y ${others.length} más`;
  return `${fact} Ahí ${who} en atención: no pases a nadie más sin revisar.`;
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
