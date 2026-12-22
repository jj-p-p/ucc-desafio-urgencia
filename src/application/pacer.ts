import { catchUp, isBehind } from './catch-up.ts';
import { msToNextMinute } from './clock.ts';
import { LIMITS } from './limits.ts';
import type { ApplicationDependencies } from './ports.ts';
import type { TurnSession } from './turn-session.ts';
import { isRunning } from './turn-state.ts';

export interface Pacer {
  /** Tras cada cambio del turno: parte, se detiene o toma el ritmo nuevo. */
  sync(): void;
  /**
   * A ritmo real, pone la hora al día sin esperar el minuto siguiente: si el equipo estuvo
   * suspendido, lo que se registre o se lea ahora no puede quedar con la hora de antes.
   */
  catchUp(): void;
  stop(): void;
}

/** Mueve el reloj de un turno en marcha. A ritmo `real` despierta una vez por minuto. */
export function createPacer(
  turn: TurnSession,
  { timers, wallClock, log }: Pick<ApplicationDependencies, 'timers' | 'wallClock' | 'log'>,
): Pacer {
  let cancel: (() => void) | null = null;
  let scheduledPace: object | null = null;

  function sync(): void {
    const { playback, turn: record } = turn.state;
    const pace = playback ?? record.realTime;
    if (cancel && pace === scheduledPace) return;
    stop();
    if (!pace) return;
    scheduledPace = pace;
    const wait = record.realTime
      ? msToNextMinute(record.realTime.since, wallClock().getTime())
      : LIMITS.clockTickMs;
    cancel = timers.after(wait, tick);
  }

  function tick(): void {
    cancel = null;
    advance();
    sync();
  }

  function advance(): void {
    if (!isRunning(turn.state)) return;
    if (!isBehind(turn.state, wallClock().getTime(), timers.now())) return;
    try {
      turn.commit(catchUp);
    } catch (error) {
      // Nada se pierde: el próximo paso vuelve a calcular cuánto hay que avanzar.
      log('No se pudo avanzar el reloj de un turno.', { error: String(error) });
    }
  }

  function stop(): void {
    cancel?.();
    cancel = null;
  }

  return {
    sync,
    stop,
    catchUp() {
      if (turn.state.turn.realTime) advance();
    },
  };
}
