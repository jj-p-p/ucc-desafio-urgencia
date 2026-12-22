import type { Board, QueueRow, UnresolvedRow } from '../../../src/contract.ts';
import { clockTime } from './format.ts';
import type { Pending } from './pending.ts';
import * as T from './texts.ts';

const sameBox = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function boxOf(row: Pick<QueueRow, 'asignacion'>): string | null {
  return row.asignacion?.estado === 'asignado' ? row.asignacion.box : null;
}

/** Who else appears in a box: being assigned does not make it free. */
export interface Clash {
  inside: string[];
  /** Somebody else who has it assigned and has not entered either. */
  shared: string | null;
}

export function clashOf(row: QueueRow, { boxes }: Pick<Board, 'boxes'>): Clash {
  const box = boxOf(row);
  const view = box ? boxes.find((candidate) => sameBox(candidate.box, box)) : undefined;
  const others = (codes: readonly string[]) => codes.filter((code) => code !== row.paciente_id);
  return {
    inside: others(view?.en_atencion ?? []),
    shared: others(view?.asignado_a ?? [])[0] ?? null,
  };
}

export interface Mark {
  tone: 'warning' | 'quiet';
  text: string;
  /** For the first line of the row on a phone, where nothing wraps. */
  short: string;
  /** The title of the group already says it. */
  raised?: true;
}

const warning = (text: string, short = text): Mark => ({ tone: 'warning', text, short });
const quiet = (text: string, short = text): Mark => ({ tone: 'quiet', text, short });

export interface RowContext {
  board: Pick<Board, 'cola' | 'boxes' | 'sistema_camas' | 'por_aclarar' | 'turno'>;
  ended: boolean;
  /** Asked here and refused because there were too many at once. */
  refused?: ReadonlySet<string>;
}

const isPending = (row: QueueRow) =>
  row.asignacion !== null && row.asignacion.pendiente_desde !== null;

function unclearMark(rows: readonly UnresolvedRow[], row: QueueRow): Mark | null {
  const found = rows.find(
    ({ paciente_id, causa }) => paciente_id === row.paciente_id && causa === 'triage_mas_urgente',
  );
  if (!found?.categoria) return null;
  const hour = clockTime(found.hora_categoria ?? found.desde);
  return warning((found.origen === 'tablero' ? T.ET7 : T.ET8)(found.categoria, hour));
}

function boxMark(row: QueueRow, { board, ended }: RowContext): Mark | null {
  const status = row.asignacion?.estado;
  if (status === 'cerrada') return warning(ended ? T.TE9 : T.ET16);
  if (isPending(row)) return ended ? warning(T.TE9) : warning(T.ET5);
  if (status === 'requiere_revision') return warning(ended ? T.TE9 : T.ET5);
  const box = boxOf(row);
  if (!box) return null;
  const { inside, shared } = clashOf(row, board);
  if (inside.length > 0) return warning(T.ET10(box, inside));
  if (shared) return warning(T.ET17(box, shared));
  return null;
}

/** Everything worth knowing of a person that waits, from the most to the least urgent. */
export function marksOf(row: QueueRow, context: RowContext): Mark[] {
  const clash = boxMark(row, context);
  const { triage_corregido: corrected, paso_por_registrar: missing } = row;
  return [
    unclearMark(context.board.por_aclarar, row),
    missing && warning(T.ET15(missing.box)),
    context.refused?.has(row.paciente_id) && !row.asignacion ? warning(T.ET19) : null,
    clash,
    corrected && quiet(T.ET9(corrected.categoria_anterior, row.categoria_triage)),
    row.escalada ? { ...quiet(T.ET4(row.categoria_efectiva)), raised: true as const } : null,
  ].filter((mark) => mark !== null);
}

/**
 * `mover` sends the person to the box at once; `pasar` opens the dialog, because there is
 * something to decide. `buscando` and `esperar` do nothing: the bed system is answering, or every
 * box has somebody in it.
 */
export type RowAction =
  'mover' | 'pasar' | 'pedir' | 'reintentar' | 'con_hora' | 'buscando' | 'esperar';

export interface Step {
  tipo: RowAction;
  text: string;
  short?: string;
  box: string | null;
}

const choose: Step = { tipo: 'pasar', text: T.BF.choose, box: null };

/**
 * Somebody else is in their box: an empty one, or their turn. An empty box is offered to one person,
 * the first in the queue who needs it, even if it waits for somebody further back.
 */
function elsewhere(row: QueueRow, { boxes, cola }: RowContext['board'], box: string): Step {
  const place = cola.findIndex(({ paciente_id }) => paciente_id === row.paciente_id);
  const ahead = cola.slice(0, Math.max(0, place));
  const empty = boxes.filter((view) => view.en_atencion.length === 0 && !view.paso_por_registrar);
  const promised = empty.filter(
    ({ asignado_a }) =>
      asignado_a.length > 0 && !ahead.some(({ paciente_id }) => asignado_a.includes(paciente_id)),
  );
  const offered = [...empty.filter(({ asignado_a }) => asignado_a.length === 0), ...promised];
  const free = offered[ahead.filter((other) => clashOf(other, { boxes }).inside.length > 0).length];
  if (free) return { tipo: 'mover', text: T.BF.moveTo(free.box), box: free.box };
  // Only a C1 may share a box, and somebody has to decide which.
  if (row.categoria_triage === 1) return choose;
  return { tipo: 'esperar', text: T.BF.wait(box), box: null };
}

/** Whether the row has to say why its button is that one: the box is not simply theirs. */
export function needsReason(row: QueueRow, step: Step): boolean {
  if (step.tipo === 'mover') return !sameBox(boxOf(row) ?? '', step.box ?? '');
  return step.tipo === 'esperar' || (step.tipo === 'pasar' && step.box === null);
}

/** One path: ask for a box, wait for it, go in. Anything else is in the panel of the person. */
export function actionOf(row: QueueRow, { board, ended }: RowContext): Step {
  const box = boxOf(row);
  if (ended) return { tipo: 'con_hora', text: T.BD.pastFact, short: T.BD.pastFactShort, box };
  if (box) {
    const { inside } = clashOf(row, board);
    const view = board.boxes.find((candidate) => sameBox(candidate.box, box));
    if (inside.length > 0) return elsewhere(row, board, box);
    return view?.paso_por_registrar
      ? { tipo: 'pasar', text: T.BF.check(box), box }
      : { tipo: 'mover', text: T.BF.moveTo(box), box };
  }
  if (board.sistema_camas.estado === 'caido' || isPending(row)) return choose;
  const { asignacion } = row;
  if (!asignacion) return { tipo: 'pedir', text: T.BF.ask, box: null };
  if (asignacion.estado === 'solicitando') {
    return { tipo: 'buscando', text: T.BF.searching, box: null };
  }
  return choose;
}

// ---------------------------------------------------------------- What was just done

/** How long «Deshacer» stays where the person was. */
export const UNDO_MS = 6_000;
/** What an action answered stays on the screen this long: enough to read it twice. */
export const RECEIPT_MS = 15_000;

/** Somebody who just went into a box or left it, still in their place. */
export interface Done {
  tipo: 'paso' | 'salida';
  paciente: string;
  box: string;
  /** What to annul, or null if another system had already reported it. */
  event: string | null;
  /** As they were in the queue, and their place within their group. */
  row: QueueRow | null;
  place: number;
  at: number;
}

export type Entry = { row: QueueRow; done: Done | null };

/** A group of the queue with whoever just left it, each one where they were. */
export function withDone(rows: readonly QueueRow[], done: readonly Done[]): Entry[] {
  const entries: Entry[] = rows
    .filter((row) => !done.some((gone) => gone.paciente === row.paciente_id))
    .map((row) => ({ row, done: null }));
  for (const gone of done.toSorted((a, b) => a.place - b.place)) {
    if (gone.row) entries.splice(gone.place, 0, { row: gone.row, done: gone });
  }
  return entries;
}

// ---------------------------------------------------------------- Filters

export type Filter = 'toda' | 'con_box' | 'c1_y_c2' | 'excedidas' | 1 | 2 | 3 | 4 | 5;

export function filterRows(rows: readonly QueueRow[], filter: Filter, pending: Pending) {
  if (filter === 'toda') return rows;
  if (typeof filter === 'number') return rows.filter((row) => row.categoria_triage === filter);
  const group = { con_box: 'con_box', c1_y_c2: 'c1_y_c2', excedidas: 'excedidos' } as const;
  const codes = new Set(pending[group[filter]].personas);
  return rows.filter(({ paciente_id }) => codes.has(paciente_id));
}
