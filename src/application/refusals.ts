import type {
  ClinicalEvent,
  Episode,
  EventWindow,
  Minute,
  Projection,
  RejectionReason,
} from '../domain/types.ts';
import { originOf } from './origin.ts';
import { factText, timeText } from './texts.ts';
import { worsenedText } from './worsening-texts.ts';

/** Por qué un evento no quedó registrado, y qué hacer. */

/** Lo que se sabía de la persona a la hora del evento, y las horas que admite el turno. */
export interface RejectionContext {
  readonly visit: Episode | null;
  readonly window: EventWindow;
  readonly now: Minute;
}

/** «No se registró {hecho} de {p}: razón. Qué hacer.» Describe el momento, con sus horas. */
export function rejectionText(
  reason: RejectionReason,
  event: ClinicalEvent,
  context: RejectionContext,
): string {
  const refused = `No se registró ${factText(event)} de ${event.patientId}`;
  const time = (at: Minute) => timeText(at, context.now);
  const { visit } = context;
  switch (reason) {
    case 'no_arrival':
      return `${refused}: falta su llegada. Regístrala primero, con su hora.`;
    case 'no_triage':
      return `${refused}: todavía no tiene triage. Registra primero su triage.`;
    case 'no_care_start':
      return `${refused}: todavía no pasa a un box. Registra primero ese paso.`;
    case 'episode_closed': {
      const closed = visit?.closedAt == null ? '' : ` a las ${time(visit.closedAt)}`;
      return `${refused}: ya salió${closed}. Si volvió, registra su llegada.`;
    }
    case 'stage_already_recorded':
      return `${refused}: ${alreadyRecorded(event, visit, time)}`;
    case 'outside_window':
      return outsideText(event, context);
  }
}

/**
 * Lo mismo, para un evento que sí quedó guardado. Del tablero solo se guarda rechazado un triage de
 * quien empeoró mientras esperaba: ahí el rechazo no es una falla.
 */
export function storedRejectionText(
  reason: RejectionReason,
  event: ClinicalEvent,
  context: RejectionContext,
): string {
  return event.kind === 'triage' && originOf(event.id) === 'tablero'
    ? worsenedText(event, context.now)
    : rejectionText(reason, event, context);
}

function alreadyRecorded(
  { kind }: ClinicalEvent,
  visit: Episode | null,
  time: (at: Minute) => string,
): string {
  if (kind === 'arrival' && visit) {
    return `ya figura desde las ${time(visit.arrivedAt)}. Si es otra persona, usa otro código.`;
  }
  if (kind === 'triage' && visit?.careStart) {
    return `está en atención. Avisa al equipo de ${visit.careStart.box}.`;
  }
  if (kind === 'triage' && visit?.triage) {
    const { category, at } = visit.triage;
    return `ya tiene triage C${category} de las ${time(at)}. Si empeoró o se anotó mal, usa Cambiar categoría.`;
  }
  if (visit?.careStart) {
    const { box, at } = visit.careStart;
    return `figura en ${box} desde las ${time(at)}. Revisa en qué box está.`;
  }
  return 'ya pasó por esa etapa.';
}

/** Con una hora posterior al fin nunca se pide cambiarla: puede ser cierta. */
export function outsideText(
  event: ClinicalEvent,
  { window, now }: Pick<RejectionContext, 'window' | 'now'>,
): string {
  const refused = `No se registró ${factText(event)} de ${event.patientId}`;
  const time = timeText(event.at, now);
  if (event.at > window.to && now >= window.to) {
    return `${refused}, de las ${time}: es posterior al fin del turno. Extiende el turno y regístralo otra vez con esa misma hora.`;
  }
  // Su hora cabe, y aun así se rechazó: el turno se extendió después de recibirlo.
  if (event.at >= window.from && event.at <= window.to) {
    return `${refused}, de las ${time}: cuando se recibió, el turno terminaba antes. Regístralo otra vez con esa misma hora.`;
  }
  return `${refused}: la hora ${time} queda fuera de este turno. Regístralo otra vez con la hora correcta.`;
}

/** Un código ya usado para otra persona u otro hecho: este no quedó guardado. */
export function reusedCodeText(event: ClinicalEvent, first: ClinicalEvent): string {
  return `No se registró ${factText(event)} de ${event.patientId}: el código ${event.id} ya se usó para ${factText(first)} de ${first.patientId}. Envíalo otra vez con otro código.`;
}

export function conflictText({ id, patientId }: ClinicalEvent): string {
  return `${id} llegó otra vez con otros datos de ${patientId}. Se conserva lo primero: revisa cuál es correcto.`;
}

/** La visita vigente a la hora del evento; si es anterior a todas, la actual. */
export function contextOf(
  { episodes, window }: Projection,
  { patientId, at }: ClinicalEvent,
  now: Minute,
): RejectionContext {
  const visits = episodes.get(patientId) ?? [];
  const visit = visits.findLast(({ arrivedAt }) => arrivedAt <= at) ?? visits.at(-1) ?? null;
  return { visit, window, now };
}

/** Frase para un código que ya se había usado con otro contenido. */
export function conflictReason(event: ClinicalEvent, { events }: Projection): string {
  const first = events.find(({ id }) => id === event.id);
  return first && isReusedCode(event, first) ? reusedCodeText(event, first) : conflictText(event);
}

/** El código ya era de otra persona o de otro hecho: lo que trae este evento no quedó en ningún lado. */
export function isReusedCode(event: ClinicalEvent, first: ClinicalEvent | undefined): boolean {
  return first !== undefined && (first.patientId !== event.patientId || first.kind !== event.kind);
}
