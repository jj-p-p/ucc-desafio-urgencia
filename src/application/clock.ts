import type { ClockSpeed } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { Minute } from '../domain/types.ts';
import { isOpen } from './assignments.ts';
import type { TurnDraft } from './draft.ts';
import { isLive, liveMinute, TOLERANCE_MINUTES } from './live-turn.ts';
import { timeText } from './texts.ts';
import { endOf, hasEnded, isRunning, type TurnState } from './turn-state.ts';
import { type PeopleLeft, turnEndedText } from './turn-texts.ts';
import { currentlyIn } from './visits.ts';

const MS_PER_MINUTE = 60_000;

/**
 * Hora que el turno debería marcar en ese instante según su ritmo, aunque pase del fin. En pausa, la
 * que ya marca.
 */
export function dueMinute(state: TurnState, wallNow: number, processNow: number): Minute {
  const { turn, playback } = state;
  if (isLive(turn)) {
    // La hora del equipo pudo estar atrasada un rato: al corregirla se vuelve a contar del inicio.
    const real = liveMinute(turn, wallNow);
    if (real >= turn.clock) return real;
  }
  let due = turn.clock;
  if (playback && turn.speed !== 'real') {
    due = playback.clock + Math.floor(((processNow - playback.since) / 1_000) * turn.speed);
  } else if (turn.realTime) {
    const elapsed = wallNow - Date.parse(turn.realTime.since);
    due = turn.realTime.clock + Math.floor(elapsed / MS_PER_MINUTE);
  }
  return due;
}

/**
 * Si el turno marca una hora que no le toca a su ritmo. En vivo, un evento puede adelantarlo unos
 * minutos: ahí espera a que la hora real lo alcance.
 */
export function isAhead({ turn }: TurnState, due: Minute): boolean {
  return turn.clock > due + (isLive(turn) ? TOLERANCE_MINUTES : 0);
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
  const pace =
    speed === 'real' ? 'a la hora real' : `a ${String(speed).replace('.', ',')} min por segundo`;
  draft.log({ type: 'reloj', from, to: 'en_marcha', detail: `Reloj ${pace}.` });
}

export function pause(draft: TurnDraft, detail: string): void {
  draft.updateTurn({ realTime: null });
  draft.update({ playback: null });
  draft.log({ type: 'reloj', from: 'en_marcha', to: 'en_pausa', detail });
}

/**
 * Después de mover el reloj desde `from`: al llegar al fin lo detiene y anota cómo quedó el turno;
 * si se adelantó, cuenta desde ahí.
 */
export function keepPace(draft: TurnDraft, from: Minute): void {
  const { state, clock } = draft;
  if (hasEnded(state)) {
    if (from >= endOf(state)) return;
    const detail = turnEndedText(timeText(clock, clock), leftAtEnd(state));
    if (isRunning(state)) pause(draft, detail);
    else draft.log({ type: 'reloj', detail });
  } else if (
    isRunning(state) &&
    isAhead(state, dueMinute(state, Date.parse(draft.now), draft.processNow))
  ) {
    anchor(draft);
  }
}

function leftAtEnd(state: TurnState): PeopleLeft {
  return {
    queued: engine.queueAt(state.projection, state.turn.clock).length,
    untriaged: currentlyIn(state, 'arrived').length,
    inCare: currentlyIn(state, 'in_care').length,
    withoutBox: [...state.assignments.values()].filter(
      (record) => isOpen(record) && record.state.status !== 'assigned',
    ).length,
  };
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
