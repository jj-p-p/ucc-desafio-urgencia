import type { Board } from '../../../src/contract.ts';

interface Person {
  paciente_id: string;
}

/** Same people in the same order, with what is known of each one now. */
function inPlace<Row extends Person>(
  shown: readonly Row[],
  latest: readonly Row[],
  keep: (shown: Row) => Partial<Row>,
): Row[] {
  const known = new Map(latest.map((row) => [row.paciente_id, row]));
  return shown.map((row) => {
    const now = known.get(row.paciente_id);
    return now ? { ...now, ...keep(row) } : row;
  });
}

/**
 * The board while somebody acts: neither order nor members change, everything else does. The place
 * and the group are those of the row that is on the screen.
 */
export function heldBoard(shown: Board, latest: Board): Board {
  return {
    ...latest,
    cola: inPlace(shown.cola, latest.cola, ({ posicion, categoria_efectiva, escalada }) => ({
      posicion,
      categoria_efectiva,
      escalada,
    })),
    esperando_triage: inPlace(shown.esperando_triage, latest.esperando_triage, () => ({})),
    por_aclarar: shown.por_aclarar,
    en_atencion: inPlace(shown.en_atencion, latest.en_atencion, ({ box }) => ({ box })),
    boxes: shown.boxes,
  };
}

function changes<Row extends Person>(
  shown: readonly Row[],
  latest: readonly Row[],
  place: (row: Row) => unknown,
): string[] {
  const before = new Map(shown.map((row) => [row.paciente_id, place(row)]));
  const after = new Map(latest.map((row) => [row.paciente_id, place(row)]));
  const moved = [...after].filter(([id, now]) => !before.has(id) || before.get(id) !== now);
  const gone = [...before.keys()].filter((id) => !after.has(id));
  return [...moved.map(([id]) => id), ...gone];
}

export interface HeldChanges {
  cola: number;
  triage: number;
  boxes: number;
}

/** How many people enter, leave or change place in the list of each view, still not shown. */
export function heldChanges(shown: Board, latest: Board): HeldChanges {
  const steps = (board: Board) =>
    board.boxes.map(({ paso_por_registrar }) => paso_por_registrar?.evento ?? '').join();
  const missing = steps(shown) === steps(latest) ? 0 : 1;
  const triage = new Set([
    ...changes(shown.esperando_triage, latest.esperando_triage, () => 0),
    ...changes(shown.por_aclarar, latest.por_aclarar, (row) => row.mensaje),
  ]);
  const holds = (board: Board) =>
    board.boxes.flatMap(({ box, asignado_a, sin_uso }) => [
      ...asignado_a.map((paciente_id) => ({ paciente_id, box })),
      ...sin_uso.map(({ paciente_id }) => ({ paciente_id: `${paciente_id}-sin-uso`, box })),
    ]);
  const boxes = new Set([
    ...changes(shown.en_atencion, latest.en_atencion, ({ box }) => box),
    ...changes(holds(shown), holds(latest), ({ box }) => box),
  ]);
  return {
    cola: changes(shown.cola, latest.cola, (row) => `${row.categoria_efectiva}:${row.hora_triage}`)
      .length,
    triage: triage.size + missing,
    boxes: boxes.size + missing,
  };
}
