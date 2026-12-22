import type { CreateTurnRequest, TurnView } from '../contract.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { FROM_SIMULATION } from './origin.ts';
import type { TurnRecord, TurnSource } from './ports.ts';

/**
 * Turnos donde la simulación hace de hospital: trae a las personas de la jornada de ejemplo y, según
 * se eligió al crearlos, también decide a quién pasar. Ningún otro turno la usa.
 */

export type Decider = NonNullable<CreateTurnRequest['decide']>;

/** 09:20: ya hay boxes en uso y pocas personas esperando; a las 09:25 llega un grupo. */
export const HANDOVER_MINUTES = 200;

export const sourceOf = (decider: Decider): TurnSource => `simulada:${decider}`;

/** Quién pasa a las personas a un box, o null si el turno no es simulado. */
export function deciderOf({ source }: Pick<TurnRecord, 'source'>): Decider | null {
  if (source === 'simulada:persona') return 'persona';
  return source === 'simulada:simulacion' ? 'simulacion' : null;
}

export const isSimulated = (turn: TurnRecord): boolean => deciderOf(turn) !== null;

export function sourceView(turn: TurnRecord): Pick<TurnView, 'datos' | 'decide'> {
  const { source } = turn;
  const isSimulation = source === 'simulada:persona' || source === 'simulada:simulacion';
  return { datos: isSimulation ? 'simulada' : source, decide: deciderOf(turn) };
}

/** Eventos que entrega el reloj, en orden. */
export function scriptFor(
  turn: TurnRecord,
  officialEvents: readonly ClinicalEvent[],
): readonly ClinicalEvent[] {
  if (turn.source === 'oficial') return officialEvents;
  return isSimulated(turn) ? arrivalsAndTriages(officialEvents) : [];
}

/** Con otro código, para que se sepa que aquí los puso la simulación. Sin los repetidos. */
function arrivalsAndTriages(officialEvents: readonly ClinicalEvent[]): ClinicalEvent[] {
  const events = new Map<string, ClinicalEvent>();
  for (const event of officialEvents) {
    if (event.kind !== 'arrival' && event.kind !== 'triage') continue;
    if (!events.has(event.id)) {
      events.set(event.id, { ...event, id: `${FROM_SIMULATION}E-${event.id}` });
    }
  }
  return [...events.values()];
}
