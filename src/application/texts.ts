import type { AttemptResult } from '../contract.ts';
import { parser } from '../domain/parse.ts';
import type {
  AssignmentState,
  ClinicalEvent,
  Minute,
  RejectionReason,
  Unresolved,
} from '../domain/types.ts';

/** Frases que leen las personas, en el tablero y en la bitácora. */

export const FULL_TURN_TEXT = 'El turno llegó a su tope de eventos y no admite más.';

const MINUTES_PER_DAY = 1_440;

/** La hora sola si es del mismo día que `reference`; si no, también la fecha. */
export function timeText(at: Minute, reference: Minute): string {
  const [date = '', time = ''] = parser.formatTime(at).split('T');
  const isSameDay = Math.floor(at / MINUTES_PER_DAY) === Math.floor(reference / MINUTES_PER_DAY);
  return isSameDay ? time : `${time} del ${date}`;
}

export function rejectionText(reason: RejectionReason, patientId: string): string {
  switch (reason) {
    case 'no_arrival':
      return `${patientId} no tiene una llegada registrada.`;
    case 'no_triage':
      return `${patientId} todavía no tiene triage.`;
    case 'no_care_start':
      return `${patientId} no tiene un inicio de atención.`;
    case 'stage_already_recorded':
      return `${patientId} ya pasó por esta etapa.`;
    case 'episode_closed':
      return `La última visita de ${patientId} ya se cerró. Falta una llegada nueva.`;
    case 'outside_window':
      return `La hora del evento de ${patientId} no corresponde a este turno.`;
  }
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

/** `events` son los que explican el caso, en orden canónico; `current`, la situación vigente. */
export function unresolvedText(
  { patientId, cause, category, since }: Unresolved,
  events: readonly ClinicalEvent[],
  current: { readonly careStartedAt: Minute | null; readonly category: number | null },
  now: Minute,
): string {
  const from = timeText(since, now);
  const urgent = events.find((event) => event.kind === 'triage' && event.category === category);
  const urgentAt = timeText(urgent?.at ?? since, now);
  switch (cause) {
    case 'duplicated_code':
      return `No se registró otra llegada de ${patientId}, a las ${from}, con triage C${category}. Si es otra persona, regístrala con otro código y las mismas horas.`;
    case 'uncounted_triage':
      return `${patientId} ya llegó, pero no está en la cola: no se registró su triage C${category} de las ${urgentAt}. Regístralo otra vez.`;
    case 'missing_arrival':
      return events.some(({ kind }) => kind === 'arrival')
        ? `${patientId} volvió a llegar a las ${from} y tiene triage C${category}, pero su visita anterior seguía abierta. Falta enviar su llegada con una hora posterior al cierre.`
        : `${patientId} tiene triage C${category} de las ${from}, pero no su llegada.`;
    case 'missing_close': {
      const careStartedAt =
        current.careStartedAt === null ? '' : ` desde las ${timeText(current.careStartedAt, now)}`;
      return `${patientId} volvió a llegar a las ${from}, pero figura en atención${careStartedAt}. Falta el alta anterior.`;
    }
    case 'more_urgent_triage':
      return `${patientId} está en la cola como C${current.category}, pero se rechazó un triage C${category} de las ${urgentAt}.`;
    case 'outside_window':
      return `${patientId} tiene un evento con hora ${from}, que no corresponde a este turno. Falta enviarlo de nuevo con la hora correcta y otro identificador.`;
  }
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
