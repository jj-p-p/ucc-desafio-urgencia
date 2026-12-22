const BOXES = Array.from({ length: 8 }, (_, index) => `BOX-${index + 1}`);

export interface BoxRecord {
  /** El último entregado, o null si no hay. */
  readonly last: string | null;
  /** Box de cada reserva que todavía espera a alguien. */
  readonly reserved: readonly string[];
  /** Box de cada persona que está en uno. Un nombre se repite si lo comparten. */
  readonly occupied: readonly string[];
}

/**
 * Box para una clave nueva: el que tiene menos reservas vigentes, luego menos personas adentro y
 * luego el que sigue en la rueda al último entregado. Si todos están en uso igual entrega uno: el
 * contrato no tiene una respuesta para «no hay box», y un 503 parecería una falla.
 */
export function chooseBox({ last, reserved, occupied }: BoxRecord): string {
  const first = BOXES.indexOf(last ?? '') + 1;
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
