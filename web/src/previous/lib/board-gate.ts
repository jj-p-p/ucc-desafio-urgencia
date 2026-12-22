import type { Board } from '../../../../src/contract.ts';

const QUIET_MS = 1_500;
const MAX_HOLD_MS = 5_000;

/**
 * Evita que la cola cambie justo bajo el puntero y alguien pida box para otra persona. Mientras el
 * puntero se mueve sobre ella, los tableros nuevos esperan; con el puntero quieto se muestran, y
 * aunque no pare de moverse nunca esperan más de cinco segundos.
 */
export function createBoardGate(show: (board: Board) => void) {
  let waiting: Board | null = null;
  let heldSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function release() {
    clearTimeout(timer);
    heldSince = null;
    if (!waiting) return;
    const board = waiting;
    waiting = null;
    show(board);
  }

  return {
    receive(board: Board) {
      if (heldSince === null) show(board);
      else waiting = board;
    },
    hold() {
      const now = Date.now();
      heldSince ??= now;
      clearTimeout(timer);
      timer = setTimeout(release, Math.min(QUIET_MS, heldSince + MAX_HOLD_MS - now));
    },
    /** Olvida lo retenido, por ejemplo al cambiar de turno. */
    reset() {
      waiting = null;
      release();
    },
  };
}
