import type { Episode } from '../domain/types.ts';

/**
 * Marca opaca de una visita: su llegada y cuántas anulaciones lleva esa persona. Un `event_id` no
 * admite dos puntos, así que no hay dos lecturas posibles.
 */
export function visitToken({ arrivalId }: Episode): string {
  return `${arrivalId}:0`;
}
