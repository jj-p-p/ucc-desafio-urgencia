import { sameBox } from '../domain/boxes.ts';
import { engine } from '../domain/engine.ts';
import type { Minute, QueueEntry } from '../domain/types.ts';
import { assignmentFor } from './assignments.ts';
import { LISTED_BOXES } from './boxes.ts';
import type { TurnState } from './turn-state.ts';
import { currentlyIn } from './visits.ts';

/**
 * Los boxes como los ve la simulación. Solo ella puede suponer que uno está vacío y limpio: en los
 * demás turnos nadie lo informa.
 */

/** Entre una persona y la siguiente. Supuesto de la demostración, sin fuente clínica. */
const CLEANING_MINUTES = 10;

/** Box que espera a alguien de la cola. */
export interface Reservation {
  readonly box: string;
  readonly row: QueueEntry;
  /** Desde cuándo se sabe. */
  readonly since: Minute;
}

/** Sin nadie en atención y ya limpios, en orden. */
export function readyBoxes(state: TurnState): string[] {
  const { projection, turn } = state;
  const busy = [...projection.episodes.values()].flat().flatMap(({ careStart, closedAt }) => {
    const isLeft = closedAt !== null && closedAt + CLEANING_MINUTES <= turn.clock;
    return careStart && !isLeft ? careStart.box : [];
  });
  return LISTED_BOXES.filter((box) => !busy.some((name) => sameBox(name, box)));
}

/**
 * En el orden de la cola. Dos personas pueden tener el mismo box: el sistema de camas repite cuando
 * todos están en uso. Un nombre que no es de los ocho no espera a nadie, porque nunca quedaría vacío.
 */
export function reservationsIn(state: TurnState, queue: readonly QueueEntry[]): Reservation[] {
  return queue.flatMap((row) => {
    const visit = engine.currentEpisode(state.projection, row.patientId);
    const request = visit && assignmentFor(state, visit);
    if (request?.state.status !== 'assigned') return [];
    const { box: given } = request.state;
    const box = LISTED_BOXES.find((name) => sameBox(name, given));
    if (!box) return [];
    return { box, row, since: state.assignedAt.get(row.patientId) ?? request.requestedAt };
  });
}

/** El de la atención que empezó antes, para compartirlo. */
export function longestOccupiedBox(state: TurnState): string | null {
  const [first] = currentlyIn(state, 'in_care').flatMap(({ careStart }) =>
    LISTED_BOXES.filter((name) => sameBox(name, careStart?.box ?? '')),
  );
  return first ?? null;
}
