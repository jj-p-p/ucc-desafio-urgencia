import type { ClockSpeed } from '../contract.ts';
import type { Minute } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { endOf, isRunning, type TurnState } from './turn-state.ts';

const MS_PER_MINUTE = 60_000;

/** Hora que el turno debería marcar en ese instante según su ritmo. En pausa, la que ya marca. */
export function dueMinute(state: TurnState, wallNow: number, processNow: number): Minute {
  const { turn, playback } = state;
  let due = turn.clock;
  if (playback && turn.speed !== 'real') {
    due = playback.clock + Math.floor(((processNow - playback.since) / 1_000) * turn.speed);
  } else if (turn.realTime) {
    const elapsed = wallNow - Date.parse(turn.realTime.since);
    due = turn.realTime.clock + Math.floor(elapsed / MS_PER_MINUTE);
  }
  return Math.min(due, endOf(turn));
}

/** Milisegundos que faltan para que cambie el minuto a ritmo `real`. */
export function msToNextMinute(since: string, wallNow: number): number {
  const elapsed = (wallNow - Date.parse(since)) % MS_PER_MINUTE;
  return elapsed < 0 ? -elapsed : MS_PER_MINUTE - elapsed;
}

export function play(draft: TurnDraft, speed: ClockSpeed): void {
  const from = isRunning(draft.state) ? 'en_marcha' : 'en_pausa';
  draft.updateTurn({ speed });
  anchor(draft);
  const pace = speed === 'real' ? 'a la hora real' : `a ${speed} min por segundo`;
  draft.log({ type: 'reloj', from, to: 'en_marcha', detail: `Reloj ${pace}.` });
}

export function pause(draft: TurnDraft, detail: string): void {
  draft.updateTurn({ realTime: null });
  draft.update({ playback: null });
  draft.log({ type: 'reloj', from: 'en_marcha', to: 'en_pausa', detail });
}

/** Después de mover el reloj: lo detiene al llegar al fin y, si se adelantó, cuenta desde ahí. */
export function keepPace(draft: TurnDraft): void {
  if (!isRunning(draft.state)) return;
  if (draft.clock >= endOf(draft.state.turn)) {
    pause(draft, 'El turno llegó a su fin.');
  } else if (draft.clock > dueMinute(draft.state, Date.parse(draft.now), draft.processNow)) {
    anchor(draft);
  }
}

function anchor(draft: TurnDraft): void {
  const { clock } = draft;
  if (draft.state.turn.speed === 'real') {
    draft.updateTurn({ realTime: { since: draft.now, clock } });
    draft.update({ playback: null });
  } else {
    draft.updateTurn({ realTime: null });
    draft.update({ playback: { since: draft.processNow, clock } });
  }
}
