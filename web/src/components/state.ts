import type { Board, QueueRow } from '../../../src/contract.ts';
import { clashOf } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';

/** A pause is said once, next to the hour: only data that may be wrong is told apart here. */
const DOUBTFUL = new Set(['sin_datos', 'no_avanza']);

/** Nothing that says nobody is waiting may be read from a board that may have changed. */
export function useUpToDate(text: string, cause = true): string {
  const { health, board } = useTurn();
  if (!DOUBTFUL.has(health) && board.turno.registros.estado !== 'lleno') return text;
  return T.DATA_OF(board.reloj.hora.slice(11)) + (cause ? T.CAUSE[health] : '');
}

/** Who else is in the box of this person, before anybody walks there. */
export function clashText(row: QueueRow, list: Board): string | null {
  const box = row.asignacion?.estado === 'asignado' ? row.asignacion.box : null;
  if (!box) return null;
  const { inside, shared } = clashOf(row, list);
  if (inside.length > 0) {
    const text = T.ET10(box, inside);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return shared ? T.ET17(box, shared) : null;
}
