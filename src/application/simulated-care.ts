import { engine } from '../domain/engine.ts';
import type { ClinicalEvent, Episode, QueueEntry } from '../domain/types.ts';
import { assignmentFor } from './assignments.ts';
import { FROM_SIMULATION } from './origin.ts';
import { deciderOf, HANDOVER_MINUTES } from './simulated-turn.ts';
import { annulmentsIn, type TurnState } from './turn-state.ts';
import { currentlyIn } from './visits.ts';
import { longestOccupiedBox, readyBoxes, reservationsIn } from './ward.ts';

/**
 * Lo que la simulación hace en un minuto. Solo depende del estado, del minuto y de la semilla: nunca
 * del tiempo real. Los números son supuestos de la demostración, sin fuente clínica; están en
 * docs/supuestos.md.
 */

/** Minutos de atención de C1 a C5, en promedio. */
const MEAN_CARE = { 1: 120, 2: 90, 3: 60, 4: 30, 5: 20 } as const;
const SHORTEST_CARE = 10;
/** 11 de las 39 salidas de la jornada de ejemplo. */
const HOSPITALIZED_SHARE = 11 / 39;
/** Lo que demora en llegar a un box que ya le asignaron. */
const TRANSFER_MINUTES = 3;
/** Cuánto espera una respuesta del sistema de camas antes de ir a cualquier box. */
const REQUEST_PATIENCE = 120;
const REVIEW_PATIENCE = 10;
/** Boxes vacíos que deja al entregar el turno. */
const BOXES_LEFT = 2;
/** Alguien lo deshizo a propósito: por este rato no se repite. */
const UNDONE_MINUTES = 10;

const NOBODY: ReadonlySet<string> = new Set();

/**
 * Lo próximo que ocurre en el minuto que marca el reloj, o null si no queda nada. Se registra y se
 * vuelve a preguntar. `skipped` son las personas cuyo paso no se admitió en este minuto.
 */
export function nextSimulatedStep(
  state: TurnState,
  skipped: ReadonlySet<string> = NOBODY,
): ClinicalEvent | null {
  return nextExit(state, skipped) ?? (isDeciding(state) ? nextPass(state, skipped) : null);
}

/** Con «Tú decides», solo hasta la hora en que el turno se entrega. */
function isDeciding({ turn }: TurnState): boolean {
  return deciderOf(turn) === 'simulacion' || turn.clock <= turn.startsAt + HANDOVER_MINUTES;
}

/** Con «Tú decides» se recibe con lugar: con los ocho en uso no habría nada que hacer al empezar. */
const isLeavingRoom = ({ turn }: TurnState): boolean => deciderOf(turn) === 'persona';

function nextExit(state: TurnState, skipped: ReadonlySet<string>): ClinicalEvent | null {
  const { clock, seed } = state.turn;
  const visit = currentlyIn(state, 'in_care').find(
    (known) =>
      !skipped.has(known.patientId) &&
      known.careStart !== null &&
      clock - known.careStart.at >= careMinutes(known, seed) &&
      !wasJustUndone(state, known, ['discharge', 'hospitalization']),
  );
  if (!visit) return null;
  const isHospitalized = chance(seed, 'h', visit.arrivalId) < HOSPITALIZED_SHARE;
  return {
    id: idOf('S', visit, state),
    kind: isHospitalized ? 'hospitalization' : 'discharge',
    patientId: visit.patientId,
    at: clock,
  };
}

function careMinutes({ arrivalId, triage }: Episode, seed: number): number {
  const mean = MEAN_CARE[triage?.category ?? 3];
  return Math.max(SHORTEST_CARE, Math.round(mean * (0.6 + 0.8 * chance(seed, 'd', arrivalId))));
}

function nextPass(state: TurnState, skipped: ReadonlySet<string>): ClinicalEvent | null {
  const { clock, bedSystemDown } = state.turn;
  const queue = engine.queueAt(state.projection, clock);
  if (queue.length === 0) return null;
  const ready = readyBoxes(state);
  if (isLeavingRoom(state) && ready.length <= BOXES_LEFT && queue[0]?.triageCategory !== 1)
    return null;
  const reservations = reservationsIn(state, queue);
  const candidates = queue.filter(
    ({ patientId }) => !skipped.has(patientId) && !wasJustPassed(state, patientId),
  );
  const anywhere = candidates.filter((row) => {
    const own = reservations.find((known) => known.row === row);
    // C1 y C2 nunca esperan al sistema de camas.
    if (isUrgent(row)) return !own || !ready.includes(own.box);
    return !own && !bedSystemDown && !isWaitingForAnswer(state, row);
  });

  const free = ready.find((box) => !reservations.some((known) => known.box === box));
  const [first] = anywhere;
  if (free && first) return passTo(state, first, free);
  // Sin otro box, el más urgente usa el que espera a alguien menos urgente.
  for (const row of anywhere.filter(isUrgent)) {
    const lent = ready.find((box) =>
      reservations.every((known) => known.box !== box || isLessUrgent(known.row, row)),
    );
    const box = lent ?? (row.triageCategory === 1 ? longestOccupiedBox(state) : null);
    if (box) return passTo(state, row, box);
  }
  const due = reservations.find(
    ({ box, row, since }) =>
      candidates.includes(row) && ready.includes(box) && clock - since >= TRANSFER_MINUTES,
  );
  return due ? passTo(state, due.row, due.box) : null;
}

const isUrgent = ({ triageCategory }: QueueEntry) => triageCategory <= 2;

const isLessUrgent = (a: QueueEntry, b: QueueEntry) => a.effectiveCategory > b.effectiveCategory;

function isWaitingForAnswer(state: TurnState, { patientId }: QueueEntry): boolean {
  const visit = engine.currentEpisode(state.projection, patientId);
  const request = visit && assignmentFor(state, visit);
  if (!request) return false;
  const waited = state.turn.clock - request.requestedAt;
  switch (request.state.status) {
    case 'requesting':
    case 'pending':
      return waited < REQUEST_PATIENCE;
    case 'needs_review':
      return waited < REVIEW_PATIENCE;
    default:
      return false;
  }
}

function wasJustPassed(state: TurnState, patientId: string): boolean {
  const visit = engine.currentEpisode(state.projection, patientId);
  return visit !== null && wasJustUndone(state, visit, ['care_start']);
}

function wasJustUndone(
  { orders, projection, turn }: TurnState,
  { patientId, arrivedAt }: Episode,
  kinds: ReadonlyArray<ClinicalEvent['kind']>,
): boolean {
  return annulmentsIn(orders).some(({ order, turnClock }) => {
    if (order.patientId !== patientId || turn.clock - turnClock >= UNDONE_MINUTES) return false;
    const undone = projection.events.find(({ id }) => id === order.eventId);
    return undone !== undefined && undone.at >= arrivedAt && kinds.includes(undone.kind);
  });
}

function passTo(state: TurnState, { patientId }: QueueEntry, box: string): ClinicalEvent | null {
  const visit = engine.currentEpisode(state.projection, patientId);
  if (!visit) return null;
  return { id: idOf('A', visit, state), kind: 'care_start', patientId, at: state.turn.clock, box };
}

/** Único y siempre el mismo: esa visita, ese paso y ese minuto. */
function idOf(step: 'A' | 'S', { arrivalId }: Episode, { turn }: TurnState): string {
  const visit = hash(arrivalId).toString(16).padStart(8, '0');
  return `${FROM_SIMULATION}${step}-${visit}-${turn.clock - turn.startsAt}`;
}

/** Entre 0 y 1, siempre igual para esa semilla, ese motivo y esa visita. */
function chance(seed: number, reason: string, arrivalId: string): number {
  return hash(`${seed}|${reason}|${arrivalId}`) / 2 ** 32;
}

/** FNV-1a con mezcla final: textos parecidos dan números muy distintos. */
function hash(text: string): number {
  let value = 2_166_136_261;
  for (const letter of text) value = Math.imul(value ^ letter.charCodeAt(0), 16_777_619);
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b);
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35);
  value ^= value >>> 16;
  return value >>> 0;
}
