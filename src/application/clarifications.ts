import type { UnresolvedRow } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import {
  type ClearableCause,
  changedNoticeText,
  clarifiedText,
  nobodyEnteredText,
} from './clarification-texts.ts';
import { openWrongSteps } from './missing-steps.ts';
import { answer, notAllowed, type OrderRequest } from './orders.ts';
import type { OrderResult } from './ports.ts';
import { fieldsOf, invalid } from './requests.ts';
import { requireRoomForOrder } from './room.ts';
import type { TurnState } from './turn-state.ts';
import { clearedEvents, clearedKey, unresolvedRows } from './unresolved.ts';

/** Los demás casos terminan solos cuando llega el registro que falta. */
const CLEARABLE: ReadonlySet<UnresolvedRow['causa']> = new Set<ClearableCause>([
  'codigo_repetido',
  'salida_tras_anular',
  'evento_no_registrado',
]);

/** Alguien revisó un caso por aclarar. `eventos` es la lista que vio: si cambió, no vale. */
export function clarify(request: OrderRequest): OrderResult {
  const { turn, patientId, command } = request;
  const { eventos } = fieldsOf(command);
  if (!isTextList(eventos)) {
    throw invalid('eventos: debe ser la lista que muestra el aviso');
  }
  const { state } = turn;
  const visit = engine.currentEpisode(state.projection, patientId);
  const cleared = clearedEvents(state);
  if (eventos.every((eventId) => cleared.has(clearedKey(patientId, eventId)))) {
    return answer(request, visit?.arrivalId, false);
  }
  const detail = shownNotice(state, patientId, eventos);
  if (detail === null) {
    throw notAllowed(changedNoticeText(patientId, visit, state.turn.clock));
  }
  turn.commit((draft) => {
    requireRoomForOrder(draft, patientId);
    draft.addOrder({ type: 'clarification', patientId, eventIds: eventos });
    draft.log({ type: 'aclaracion', patientId, detail });
  });
  return answer(request, visit?.arrivalId, true);
}

/** Qué anotar en el historial, o null si nada en pantalla muestra justo esos eventos. */
function shownNotice(
  state: TurnState,
  patientId: string,
  eventIds: readonly string[],
): string | null {
  const row = unresolvedRows(state).find(({ paciente_id }) => paciente_id === patientId);
  if (row && isClearable(row.causa) && row.eventos.join() === eventIds.join()) {
    return clarifiedText(row.causa, patientId);
  }
  const step = openWrongSteps(state).find(({ id }) => id === eventIds[0]);
  return step && step.patientId === patientId && eventIds.length === 1
    ? nobodyEnteredText(step, state.turn.clock)
    : null;
}

function isClearable(cause: UnresolvedRow['causa']): cause is ClearableCause {
  return CLEARABLE.has(cause);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === 'string');
}
