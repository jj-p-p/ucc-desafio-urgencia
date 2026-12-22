import type { Board } from '../../../src/contract.ts';

export const STALE_MS = 20_000;
export const FROZEN_MS = 90_000;

/**
 * Whether the screen can claim that something is fine. In order: the first one that applies is
 * shown, because each one makes the next irrelevant.
 */
export type Health =
  'al_dia' | 'sin_datos' | 'terminado' | 'fin_de_jornada' | 'en_pausa' | 'no_avanza';

/** Measured on this computer: its clock is never compared with the one of the service. */
export interface Heard {
  /** When the last board arrived. */
  at: number;
  /** When the hour of the turn last changed. */
  hourSince: number;
}

/** An `en_vivo` turn extends itself and never ends. */
export const isEnded = ({ turno, reloj }: Board) =>
  turno.datos !== 'en_vivo' && reloj.hora >= reloj.fin;

export function healthOf(board: Board, heard: Heard, now: number): Health {
  const { reloj } = board;
  if (now - heard.at >= STALE_MS) return 'sin_datos';
  if (isEnded(board)) return 'terminado';
  if (reloj.estado === 'en_pausa') {
    return reloj.aviso === 'fin_de_jornada' ? 'fin_de_jornada' : 'en_pausa';
  }
  if (reloj.velocidad === 'real' && now - heard.hourSince >= FROZEN_MS) return 'no_avanza';
  return 'al_dia';
}

/** A turn that runs by itself: nobody expects to find it paused. */
export const runsAlone = ({ turno }: Board) => turno.datos === 'en_vivo' || turno.datos === 'vacio';
