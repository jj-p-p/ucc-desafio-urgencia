import { EXTENSION_MINUTES } from '../domain/rules.ts';
import type { ClinicalEvent, Minute } from '../domain/types.ts';
import { advanceClock } from './advance.ts';
import { dueMinute, isAhead, pause } from './clock.ts';
import type { TurnDraft } from './draft.ts';
import { extendTurn } from './extensions.ts';
import { isLive } from './live-turn.ts';
import { isIdle, isStuck } from './stops.ts';
import { timeText } from './texts.ts';
import type { TurnSession } from './turn-session.ts';
import { endOf, isRunning, type TurnState } from './turn-state.ts';
import {
  IDLE_TEXT,
  jumpText,
  NO_ROOM_TEXT,
  scriptEndedText,
  selfExtendedText,
} from './turn-texts.ts';

/** Poner el turno a la hora que le toca, también tras un corte o con el equipo suspendido. */

/** En vivo nunca se llega al fin: basta con más que el adelanto que se admite a otros sistemas. */
const MARGIN_MINUTES = 60;
/** Desde aquí, el tiempo que se recupera de una vez se avisa. */
const JUMP_MINUTES = 5;

export function isBehind(
  { state, script }: Pick<TurnSession, 'state' | 'script'>,
  wallNow: number,
  processNow: number,
): boolean {
  const due = dueMinute(state, wallNow, processNow);
  const reachable = isLive(state.turn) ? due : Math.min(due, stopOf(state, script));
  return reachable > state.turn.clock || isAhead(state, due);
}

export function catchUp(draft: TurnDraft): void {
  const due = dueMinute(draft.state, Date.parse(draft.now), draft.processNow);
  if (isLive(draft.state.turn)) {
    catchUpLive(draft, due);
    return;
  }
  const stop = stopOf(draft.state, draft.script);
  advanceClock(draft, Math.min(due, stop), isIdle);
  if (!isRunning(draft.state)) return;
  if (draft.clock >= stop) pause(draft, scriptEndedText(timeText(stop, stop)));
  else if (isStuck(draft.state, draft.script)) pause(draft, NO_ROOM_TEXT);
  else if (isIdle(draft.state)) pause(draft, IDLE_TEXT);
}

/**
 * Hasta dónde llega el reloj por sí solo. Tras el último evento de la jornada de ejemplo no pasa
 * nada: seguir solo haría crecer las esperas. Una persona puede hacerlo seguir desde ahí. En un
 * turno simulado, en cambio, quienes están siguen pasando y saliendo.
 */
function stopOf(state: TurnState, script: readonly ClinicalEvent[]): Minute {
  const end = endOf(state);
  const last = state.turn.source === 'oficial' ? script.at(-1)?.at : undefined;
  return last !== undefined && state.turn.clock < last ? Math.min(last, end) : end;
}

function catchUpLive(draft: TurnDraft, due: Minute): void {
  const from = draft.clock;
  const end = endOf(draft.state);
  const steps = Math.floor((Math.max(due, from) + MARGIN_MINUTES - end) / EXTENSION_MINUTES) + 1;
  const newEnd = end + Math.max(steps, 0) * EXTENSION_MINUTES;
  // Antes de avanzar: con el fin de antes, el reloj se detendría en él.
  if (newEnd > end) extendTurn(draft, newEnd);
  advanceClock(draft, due);
  if (newEnd > end) {
    draft.log({ type: 'reloj', detail: selfExtendedText(newEnd, steps) });
  }
  if (draft.clock - from >= JUMP_MINUTES) {
    draft.update({ jump: { from, to: draft.clock } });
    draft.log({ type: 'reloj', detail: jumpText(from, draft.clock) });
  }
}
