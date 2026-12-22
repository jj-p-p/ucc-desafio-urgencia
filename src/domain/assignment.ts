import { sameBox } from './boxes.ts';
import type { AssignmentMachine, AssignmentSignal, AssignmentState, Minute } from './types.ts';

type StateOf<Status extends AssignmentState['status']> = Extract<
  AssignmentState,
  { status: Status }
>;

function start(): AssignmentState {
  return { status: 'requesting', attempt: 0, pendingSince: null };
}

function next(state: AssignmentState, signal: AssignmentSignal): AssignmentState | null {
  if (signal.type === 'care_annulled') return reopen(state, signal.box, signal.at);
  switch (state.status) {
    case 'requesting':
      return fromRequesting(state, signal);
    case 'pending':
      if (signal.type === 'round_started') {
        return { status: 'requesting', attempt: 0, pendingSince: state.since };
      }
      return supersede(signal);
    case 'needs_review':
      return signal.type === 'round_started' ? start() : supersede(signal);
    case 'assigned':
      return signal.type === 'care_started' ? settle(state.box, signal.box) : null;
    case 'superseded':
      if (signal.type === 'round_started') return start();
      // Una confirmación tardía tampoco sirve aquí: solo `GET /estado` dice qué quedó reservado.
      return signal.type === 'reservation_checked' ? settle(signal.box, state.usedBox) : null;
    case 'orphaned':
      if (signal.type === 'round_started') return start();
      return signal.type === 'released_by_hand'
        ? { status: 'closed', box: state.box, usedBox: state.usedBox }
        : null;
    case 'closed':
      // Ese box ya se dio por revisado: con la misma clave volvería a salir, y con otra quedarían dos
      // reservas para una sola espera.
      return signal.type === 'round_started' && state.usedBox === undefined ? start() : null;
  }
}

function fromRequesting(
  state: StateOf<'requesting'>,
  signal: AssignmentSignal,
): AssignmentState | null {
  switch (signal.type) {
    case 'attempt_started':
      return signal.attempt === state.attempt + 1 ? { ...state, attempt: signal.attempt } : null;
    case 'box_confirmed':
      return { status: 'assigned', box: signal.box };
    case 'round_exhausted':
    case 'recovered':
      return { status: 'pending', since: state.pendingSince ?? signal.at };
    case 'refused':
      return { status: 'needs_review' };
    default:
      return supersede(signal);
  }
}

/** La atención empezó sin box confirmado: no se sabe si quedó uno reservado. */
function supersede(signal: AssignmentSignal): AssignmentState | null {
  return signal.type === 'care_started' ? { status: 'superseded', usedBox: signal.box } : null;
}

/** La solicitud vuelve a como estaba antes de ese paso, siempre con la misma clave. */
function reopen(state: AssignmentState, box: string, at: Minute): AssignmentState | null {
  switch (state.status) {
    case 'superseded':
      return { status: 'pending', since: at };
    case 'orphaned':
      return { status: 'assigned', box: state.box };
    case 'closed':
      if (state.box === null) return { status: 'pending', since: at };
      return state.usedBox === undefined && sameBox(state.box, box)
        ? { status: 'assigned', box: state.box }
        : null;
    default:
      return null;
  }
}

/** Compara el box reservado con el que se usó. */
function settle(reserved: string | null, usedBox: string): AssignmentState {
  return reserved === null || sameBox(reserved, usedBox)
    ? { status: 'closed', box: reserved }
    : { status: 'orphaned', box: reserved, usedBox };
}

export const assignmentMachine: AssignmentMachine = { start, next };
