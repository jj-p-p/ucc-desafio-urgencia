import type { ClockView } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { recordsView } from './room.ts';
import { nextSimulatedStep } from './simulated-care.ts';
import { deciderOf, isSimulated } from './simulated-turn.ts';
import { hasEnded, isRunning, type TurnState } from './turn-state.ts';
import { readyBoxes, reservationsIn } from './ward.ts';

/** Por qué el reloj se detiene solo. Se deduce del estado: vale igual tras recargar o reiniciar. */

/** Sin pasos durante este tiempo, seguir solo haría crecer las esperas de todos. */
const IDLE_MINUTES = 60;

type Script = readonly ClinicalEvent[];

export function stopNotice(state: TurnState, script: Script): ClockView['aviso'] {
  if (isRunning(state) || hasEnded(state)) return null;
  if (isScriptOver(state, script)) return 'fin_de_jornada';
  if (isStuck(state, script)) return 'tope_de_eventos';
  return isIdle(state) ? 'sin_pasos' : null;
}

/** La jornada de ejemplo llegó justo a su último evento. */
function isScriptOver({ turn }: TurnState, script: Script): boolean {
  return (
    turn.source === 'oficial' &&
    turn.scriptPosition === script.length &&
    turn.clock === script.at(-1)?.at
  );
}

/**
 * Hay un paso o una salida que la simulación no puede registrar. Seguir de largo dejaría a esa
 * persona donde está, sin que se note.
 */
export function isStuck(state: TurnState, script: Script): boolean {
  return (
    isSimulated(state.turn) &&
    recordsView(state, script).estado === 'lleno' &&
    nextSimulatedStep(state) !== null
  );
}

/** Con «Tú decides»: una hora sin que nadie pase, con alguien en la cola y un box donde pasar. */
export function isIdle(state: TurnState): boolean {
  const { turn, projection, playedAt } = state;
  if (deciderOf(turn) !== 'persona') return false;
  const starts = [...projection.episodes.values()]
    .flat()
    .flatMap(({ careStart }) => careStart?.at ?? []);
  if (turn.clock - Math.max(playedAt ?? turn.startsAt, ...starts) < IDLE_MINUTES) return false;
  const queue = engine.queueAt(projection, turn.clock);
  const reserved = new Set(reservationsIn(state, queue).map(({ box }) => box));
  return queue.length > 0 && readyBoxes(state).some((box) => !reserved.has(box));
}
