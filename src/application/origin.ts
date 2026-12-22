import type { Origin } from '../contract.ts';

/** Prefijos reservados: dicen quién informó un hecho sin guardar otro dato. */
export const FROM_BOARD = 'tablero-';
export const FROM_SIMULATION = 'SIM-';

export function originOf(eventId: string): Origin {
  if (hasPrefix(eventId, FROM_BOARD)) return 'tablero';
  if (hasPrefix(eventId, FROM_SIMULATION)) return 'simulacion';
  return 'sistema';
}

/** Sin distinguir mayúsculas, para que nadie los imite con otra forma. */
function hasPrefix(eventId: string, prefix: string): boolean {
  return eventId.toLowerCase().startsWith(prefix.toLowerCase());
}
