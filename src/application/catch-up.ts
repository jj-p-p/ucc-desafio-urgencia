import { EXTENSION_MINUTES } from '../domain/rules.ts';
import type { Minute } from '../domain/types.ts';
import { dueMinute, isAhead } from './clock.ts';
import type { TurnDraft } from './draft.ts';
import { extendTurn } from './extensions.ts';
import { advanceClock } from './intake.ts';
import { isLive } from './live-turn.ts';
import { endOf, type TurnState } from './turn-state.ts';
import { jumpText, selfExtendedText } from './turn-texts.ts';

/** Poner el turno a la hora que le toca, también tras un corte o con el equipo suspendido. */

/** En vivo nunca se llega al fin: basta con más que el adelanto que se admite a otros sistemas. */
const MARGIN_MINUTES = 60;
/** Desde aquí, el tiempo que se recupera de una vez se avisa. */
const JUMP_MINUTES = 5;

export function isBehind(state: TurnState, wallNow: number, processNow: number): boolean {
  const due = dueMinute(state, wallNow, processNow);
  const reachable = isLive(state.turn) ? due : Math.min(due, endOf(state));
  return reachable > state.turn.clock || isAhead(state, due);
}

export function catchUp(draft: TurnDraft): void {
  const due = dueMinute(draft.state, Date.parse(draft.now), draft.processNow);
  if (isLive(draft.state.turn)) catchUpLive(draft, due);
  else advanceClock(draft, Math.min(due, endOf(draft.state)));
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
