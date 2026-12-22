import type { ClockSpeed } from '../contract.ts';
import type { ClinicalEvent, Minute } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import type { TurnRecord } from './ports.ts';
import { factText, timeText } from './texts.ts';

/** Turnos que siguen la hora real: nadie puede adelantarlos, ni a mano ni con un evento. */

/** Diferencia normal entre el reloj de este equipo y el del sistema que envía. */
const TOLERANCE_MINUTES = 5;
const MS_PER_MINUTE = 60_000;

export function isLive({ source }: TurnRecord): boolean {
  return source === 'en_vivo';
}

/**
 * Un evento con una hora que todavía no llega movería el reloj de todos y no se puede volver atrás.
 * No se guarda, para que el mismo código sirva cuando corrijan la hora; queda en la bitácora.
 * Devuelve qué decirle a quien lo envió, o null si no está adelantado.
 */
export function refuseIfAhead(draft: TurnDraft, event: ClinicalEvent): string | null {
  const { turn } = draft.state;
  if (!isLive(turn) || event.at <= latestAccepted(turn, draft.now)) return null;
  const text = aheadText(event, turn.clock);
  draft.log({ type: 'reloj', patientId: event.patientId, detail: `${event.id}: ${text}` });
  return text;
}

/** Desde la hora real y no desde el reloj: varios eventos seguidos no pueden correr el límite. */
function latestAccepted({ startsAt, createdAt, clock }: TurnRecord, now: string): Minute {
  const elapsed = Math.floor((Date.parse(now) - Date.parse(createdAt)) / MS_PER_MINUTE);
  return Math.max(clock, startsAt + elapsed + TOLERANCE_MINUTES);
}

function aheadText(event: ClinicalEvent, clock: Minute): string {
  return `No se registró ${factText(event)} de ${event.patientId}: la hora enviada, ${timeText(event.at, clock)}, es posterior a la del turno, ${timeText(clock, clock)}. Corrige la hora y envíalo otra vez.`;
}

export function requireFreeClock(turn: TurnRecord, speed: ClockSpeed | null = null): void {
  if (!isLive(turn) || speed === 'real') return;
  throw new ApplicationError(
    'estado_no_permite',
    'Este turno sigue la hora real: no se puede adelantar ni cambiar su ritmo.',
  );
}
