import type { ClinicalEvent, Episode, EventWindow, Minute, Unresolved } from '../domain/types.ts';
import { originOf } from './origin.ts';
import { outsideText } from './refusals.ts';
import { factText, timeText, whereText } from './texts.ts';

/** Qué pasó con cada persona por aclarar y qué falta hacer. Se arma al leer: depende de ahora. */

export interface UnresolvedContext {
  /** Los que explican el caso, en orden canónico. */
  readonly events: readonly ClinicalEvent[];
  /** Visita vigente, o null si no tiene ninguna. */
  readonly visit: Episode | null;
  readonly window: EventWindow;
  readonly now: Minute;
}

export function unresolvedText(
  { patientId, cause, category, since }: Unresolved,
  { events, visit, window, now }: UnresolvedContext,
): string {
  const time = (at: Minute) => timeText(at, now);
  const decisive = events.find((event) => event.kind === 'triage' && event.category === category);
  const triagedAt = time(decisive?.at ?? since);
  switch (cause) {
    case 'duplicated_code':
      return `No se registró otra llegada de ${patientId}, a las ${time(since)}, con triage C${category}. Si es otra persona, regístrala con otro código y las mismas horas.`;
    case 'uncounted_triage':
      return `${patientId} ya llegó, pero no está en la cola: no se registró su triage C${category} de las ${triagedAt}. Regístralo otra vez.`;
    case 'missing_arrival': {
      const closedAt = visit?.closedAt ?? null;
      return closedAt !== null && events.some(({ kind }) => kind === 'arrival')
        ? `${patientId} volvió a las ${time(since)} con triage C${category}, pero su salida anterior está registrada a las ${time(closedAt)}. Si salió antes de volver, registra esa salida con su hora real: su llegada y su triage quedarán registrados.`
        : `${patientId} tiene triage C${category} de las ${triagedAt} y falta su llegada. Regístrala con hora ${triagedAt} o anterior; si es posterior, hay que repetir el triage.`;
    }
    case 'missing_close': {
      const triage = category === null ? '' : `, con triage C${category}`;
      const care = visit?.careStart;
      const place = care ? ` en ${care.box} desde las ${time(care.at)}` : '';
      return `${patientId} volvió a llegar a las ${time(since)}${triage}, pero sigue en atención${place}. Falta registrar su salida anterior.`;
    }
    case 'more_urgent_triage': {
      const current = `C${visit?.triage?.category}`;
      const hasEnded = now >= window.to;
      if (decisive && originOf(decisive.id) === 'tablero') {
        const fact = `${patientId} empeoró a las ${triagedAt}: ahora sería C${category}.`;
        return hasEnded
          ? `${fact} El turno terminó: avisa ahora al equipo y extiende el turno para elegir un box.`
          : `${fact} Su lugar en la cola no cambió: sigue como ${current}. Avisa al equipo y elige un box.`;
      }
      const fact = `${patientId} sigue como ${current}: el triage C${category} de las ${triagedAt} no cambió nada. Ve a verla: si empeoró,`;
      return hasEnded
        ? `${fact} avisa ahora al equipo y extiende el turno para elegir un box.`
        : `${fact} elige un box; si es otra persona, registra su llegada con otro código.`;
    }
    case 'closed_after_annulment':
      return `Otro sistema informó la salida de ${patientId} a las ${time(since)}, pero aquí se había anulado su paso a box. Confirma si recibió atención.`;
    case 'outside_window': {
      const [first] = events;
      return first ? outsideText(first, { window, now }) : '';
    }
  }
}

/** Un evento que no se guardó. No nombra su código: lo lee el equipo, no quien integra. */
export function lostText(event: ClinicalEvent, visit: Episode | null, now: Minute): string {
  const { patientId } = event;
  const refused = `No se registró ${factText(event)} de ${patientId}, de las ${timeText(event.at, now)}: otro sistema repitió un código. ${whereText(patientId, visit, now)}`;
  if (visit) return `${refused} Si falta, regístralo con esa hora.`;
  const missing = refused.slice(0, -1);
  return event.kind === 'arrival'
    ? `${missing}: regístrala con esa hora.`
    : `${missing}: regístrala primero, y después ${factText(event)}, con sus horas.`;
}
