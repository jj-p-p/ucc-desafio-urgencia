import type { BoxRecord } from './choose-box.ts';

/** Lo que el sistema de camas deduce de sus reservas y de los movimientos que recibió. */

export interface GivenBox {
  readonly key: string;
  readonly patientId: string;
  readonly box: string;
  /** Orden en que se asignó dentro del espacio, desde 1. */
  readonly position: number;
}

/** Movimiento que sigue en pie, en el orden en que ocurrió. */
export interface KeptMovement {
  readonly patientId: string;
  /** Box al que ingresó, o null si salió. */
  readonly box: string | null;
  /** Cuántos boxes se habían asignado al recibirlo. */
  readonly afterPosition: number;
}

export interface Occupant {
  readonly patientId: string;
  readonly box: string;
}

/**
 * Quién está en un box: quien tiene un ingreso más que salidas. Se cuentan, en vez de mirar el
 * último, porque un ingreso y una salida pueden traer la misma hora.
 */
export function occupantsOf(movements: readonly KeptMovement[]): Occupant[] {
  return [...Map.groupBy(movements, ({ patientId }) => patientId)].flatMap(([patientId, own]) => {
    const entries = own.flatMap(({ box }) => box ?? []);
    const isInside = entries.length > own.length - entries.length;
    const box = entries.at(-1);
    return isInside && box !== undefined ? [{ patientId, box }] : [];
  });
}

export function boxRecord(
  given: readonly GivenBox[],
  movements: readonly KeptMovement[],
): BoxRecord {
  const occupants = occupantsOf(movements);
  // Una reserva termina cuando su dueño ingresa a cualquier box o sale. Quien ya está adentro no
  // espera ninguno, aunque su solicitud haya llegado después de su ingreso.
  const isWaiting = ({ patientId, position }: GivenBox) =>
    !occupants.some((occupant) => occupant.patientId === patientId) &&
    !movements.some((own) => own.patientId === patientId && own.afterPosition >= position);
  return {
    last: given.at(-1)?.box ?? null,
    reserved: given.filter(isWaiting).map(({ box }) => box),
    occupied: occupants.map(({ box }) => box),
  };
}
