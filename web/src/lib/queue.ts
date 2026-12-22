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
}

const warning = (text: string, short = text): Mark => ({ tone: 'warning', text, short });
const quiet = (text: string, short = text): Mark => ({ tone: 'quiet', text, short });

export interface RowContext {
  board: Pick<Board, 'boxes' | 'sistema_camas' | 'por_aclarar' | 'turno'>;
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
  if (isPending(row)) return ended ? warning(T.TE9) : warning(T.ET5, T.ET5_SHORT);
  if (status === 'requiere_revision') return warning(ended ? T.TE9 : T.ET6);
  const box = boxOf(row);
  if (!box) return null;
  const { inside, shared } = clashOf(row, board);
  if (inside.length > 0) return warning(T.ET10(box, inside), T.ET10_SHORT(box, inside));
  if (shared) return warning(T.ET17(box, shared), T.ET17_SHORT(shared));
  return null;
}

/** Everything worth knowing of a person that waits, from the most to the least urgent. */
export function marksOf(row: QueueRow, context: RowContext): Mark[] {
  const box = boxOf(row);
  const clash = boxMark(row, context);
  const { triage_corregido: corrected, paso_por_registrar: missing } = row;
  return [
    unclearMark(context.board.por_aclarar, row),
    missing && warning(T.ET15(missing.box)),
    context.refused?.has(row.paciente_id) && !row.asignacion ? warning(T.ET19) : null,
    clash,
    corrected && quiet(T.ET9(corrected.categoria_anterior, row.categoria_triage)),
    box && clash === null ? quiet(T.ET18(box)) : null,
    row.escalada ? quiet(T.ET4) : null,
  ].filter((mark) => mark !== null);
}

export type RowAction = 'pasar' | 'pedir' | 'reintentar' | 'llamar' | 'con_hora';

export interface RowActions {
  /** Underlined, never with a border. */
  second:
    | { tipo: RowAction; text: string }
    | { tipo: 'llamado'; text: string }
    | { tipo: 'intento'; text: string }
    | null;
  main: { tipo: RowAction; text: string; short?: string; box: string | null; plain: boolean };
}

/** Whether this turn can call people to the waiting room. */
export const hasCalls = ({ turno }: Pick<Board, 'turno'>) => turno.codigo_llamados !== '';

/** A C1 is taken in person, never called. */
export function actionsOf(row: QueueRow, { board, ended }: RowContext): RowActions {
  if (ended) {
    return {
      second: null,
      main: {
        tipo: 'con_hora',
        text: T.BD.pastFact,
        short: T.BD.pastFactShort,
        box: boxOf(row),
        plain: false,
      },
    };
  }
  const choose = { tipo: 'pasar', text: T.BF.moveSomewhere, box: null, plain: false } as const;
  const { asignacion } = row;
  if (!asignacion) {
    const ask = { tipo: 'pedir', text: T.BF.ask } as const;
    return board.sistema_camas.estado === 'caido' || row.categoria_triage === 1
      ? { second: ask, main: choose }
      : {
          second: { tipo: 'pasar', text: T.BF.moveSomewhere },
          main: { ...ask, box: null, plain: true },
        };
  }
  const box = boxOf(row);
  if (box) {
    const { llamado } = row;
    const second =
      row.categoria_triage === 1 || !hasCalls(board)
        ? null
        : llamado
          ? ({ tipo: 'llamado', text: T.BS.called(llamado.vez, llamado.minutos) } as const)
          : ({ tipo: 'llamar', text: T.BS.call } as const);
    const taken = clashOf(row, board).inside.length > 0;
    return {
      second,
      main: taken ? { ...choose, box } : { ...choose, text: T.BF.moveTo(box), box },
    };
  }
  if (asignacion.estado === 'requiere_revision' || asignacion.estado === 'cerrada') {
    return { second: null, main: choose };
  }
  if (isPending(row) && asignacion.intento_actual === null) {
    return { second: { tipo: 'reintentar', text: T.BS.retry }, main: choose };
  }
  return {
    second: { tipo: 'intento', text: T.BS.attempt(asignacion.intento_actual ?? 1) },
    main: choose,
  };
}

// ---------------------------------------------------------------- «Qué hago ahora»

export interface Half {
  title: string;
  tone?: 'danger';
  row: QueueRow;
  main: { tipo: RowAction; text: string; box: string | null };
  second?: { tipo: RowAction; text: string };
  /** The only filled button of the view. */
  primary: boolean;
  /** People with a box besides this one: «y 3 más» filters them. */
  more?: number;
}

export type HalfOrText = Half | { title: string; none: 'sin_box' | 'todos_con_box' | 'nadie' };

export interface NowModel {
  first: HalfOrText;
  second: HalfOrText;
  /** A C1 that came back by mistake: the filled button is to say who entered. */
  missing: { box: string } | null;
}

/**
 * Who comes now. Whoever was just taken back from a box because it was somebody else, and that box,
 * are never offered: the same mistake would be one click away.
 */
export function nowModel(
  board: Pick<Board, 'cola' | 'boxes' | 'sistema_camas' | 'siguiente_sin_box' | 'turno'>,
  pending: Pending,
): NowModel {
  const { cola } = board;
  const down = board.sistema_camas.estado === 'caido';
  const alone = board.turno.decide === 'simulacion';
  const missingBoxes = new Set(pending.paso_por_registrar.boxes.map((box) => box.toLowerCase()));
  const offered = cola.filter((row) => row.paso_por_registrar === null);
  const move = (row: QueueRow): Half['main'] => {
    const box = boxOf(row);
    if (!box) return { tipo: 'pasar', text: T.BF.moveSomewhere, box: null };
    const taken = clashOf(row, board).inside.length > 0 || missingBoxes.has(box.toLowerCase());
    return { tipo: 'pasar', text: taken ? T.BF.moveSomewhere : T.BF.moveTo(box), box };
  };

  const withBox = (primary: boolean): HalfOrText => {
    const rows = offered.filter((row) => boxOf(row) !== null);
    const [row] = rows;
    if (!row) return { title: T.ET11, none: 'sin_box' };
    const total = pending.con_box.personas.length;
    return { title: T.ET11, row, main: move(row), primary, more: total - 1 };
  };
  const toAsk = (primary: boolean): HalfOrText => {
    const row = offered.find(({ asignacion }) => asignacion === null);
    if (!row) return { title: T.ET12.ask, none: cola.length === 0 ? 'nadie' : 'todos_con_box' };
    return {
      title: T.ET12.ask,
      row,
      main: { tipo: 'pedir', text: T.BF.ask, box: null },
      second: { tipo: 'pasar', text: T.BF.moveSomewhere },
      primary,
    };
  };
  const waiting = (): HalfOrText | null => {
    const row = offered.find((candidate) => isPending(candidate));
    if (!row) return null;
    const title = board.sistema_camas.estado === 'caido' ? T.ET12.unconfirmed : T.ET5_TITLE;
    return { title, row, main: move(row), primary: false };
  };

  const bare = cola.find((row) => row.categoria_triage === 1 && boxOf(row) === null);
  if (bare) {
    const back = bare.paso_por_registrar;
    const { asignacion } = bare;
    const first: Half = {
      title: T.ET12.c1,
      tone: 'danger',
      row: bare,
      main: { tipo: 'pasar', text: T.BF.moveSomewhere, box: null },
      primary: !alone && !back,
      ...(!asignacion && { second: { tipo: 'pedir', text: T.BF.ask } }),
      ...(asignacion && isPending(bare) && { second: { tipo: 'reintentar', text: T.BS.retry } }),
    };
    return { first, second: withBox(false), missing: back && !alone ? { box: back.box } : null };
  }

  const primary = !alone;
  const boxed = withBox(primary);
  if ('row' in boxed) {
    return { first: boxed, second: waiting() ?? toAsk(false), missing: null };
  }
  const unconfirmed = offered.find((row) => boxOf(row) === null);
  if (down && unconfirmed) {
    const first: Half = {
      title: T.ET12.unconfirmed,
      row: unconfirmed,
      main: move(unconfirmed),
      primary,
    };
    return { first, second: toAsk(false), missing: null };
  }
  const ask = toAsk(primary);
  if ('row' in ask) return { first: ask, second: waiting() ?? boxed, missing: null };
  const [missingBox] = pending.paso_por_registrar.boxes;
  const pendingHalf = waiting();
  return {
    first: pendingHalf && 'row' in pendingHalf ? { ...pendingHalf, primary } : ask,
    second: pendingHalf ? ask : boxed,
    missing: missingBox && !pendingHalf && !alone ? { box: missingBox } : null,
  };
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
