import type { BoxUse } from './types.ts';

const BOXES = Array.from({ length: 8 }, (_, index) => `BOX-${index + 1}`);

export interface GivenBox {
  readonly key: string;
  readonly box: string;
}

/**
 * Box para una clave nueva: el que tiene menos reservas vigentes, luego menos personas en atención y
 * luego el que sigue en la rueda al último entregado. Si todos están en uso igual entrega uno: el
 * contrato no tiene una respuesta para «no hay box», y un 503 parecería una falla.
 */
export function chooseBox(given: readonly GivenBox[], { occupied, released }: BoxUse): string {
  const reserved = given.filter(({ key }) => !released.includes(key)).map(({ box }) => box);
  const first = BOXES.indexOf(given.at(-1)?.box ?? '') + 1;
  const [chosen] = BOXES.map((_, step) => BOXES[(first + step) % BOXES.length] ?? '')
    .map((box) => ({ box, reserved: timesIn(reserved, box), occupied: timesIn(occupied, box) }))
    .sort((a, b) => a.reserved - b.reserved || a.occupied - b.occupied);
  if (!chosen) throw new Error('No hay boxes.');
  return chosen.box;
}

/** Quien escribe `box-1` habla de BOX-1. */
function timesIn(names: readonly string[], box: string): number {
  return names.filter((name) => name.toUpperCase() === box).length;
}
