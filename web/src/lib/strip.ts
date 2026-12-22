import type { Board, QueueRow, UnresolvedRow } from '../../../src/contract.ts';
import { ageLabel, clockTime } from './format.ts';
import type { Health } from './health.ts';
import type { Pending } from './pending.ts';
import * as T from './texts.ts';

/** How long a new notice stays coloured: a decision of the screen, not a clinical rule. */
export const FRESH_MS = 60_000;

export type StripTone = 'danger' | 'warning';

/** One fact that cannot wait. It opens the person it names. */
export interface StripPiece {
  key: string;
  text: string;
  tone?: StripTone;
  icon?: 'alert' | 'bed' | 'clock' | 'offline';
  patient?: string;
}

export interface StripInput {
  board: Board;
  pending: Pending;
  health: Health;
  heardAt: number;
  now: number;
  /** When this screen first saw each notice, or null if it was there when it opened. */
  seen: ReadonlyMap<string, number | null>;
}

/** The notice that the connection came back, among those that can be dismissed. */
export const RECONNECTED = 'conexion';
export const QUIET = 'nada';

const byCode = <Row extends { paciente_id: string }>(rows: readonly Row[], code?: string) =>
  rows.find((row) => row.paciente_id === code);

/** Only for whoever listens: on the screen it is a number, and the row says the rest. */
export function unclearText(row: UnresolvedRow, queue: readonly QueueRow[]) {
  const category = row.categoria ?? 0;
  if (row.causa === 'evento_no_registrado') return T.FR6_UNREGISTERED(row.paciente_id, category);
  const waiting = byCode(queue, row.paciente_id);
  if (row.causa === 'triage_mas_urgente' && row.origen === 'tablero' && waiting) {
    return T.FR6_WORSE(row.paciente_id, waiting.categoria_triage, category);
  }
  return T.FR6(row.paciente_id, category);
}

/** People first, from the most to the least urgent; if nobody is, what is left half done. */
export function peoplePieces({ board, pending, now, seen }: StripInput): StripPiece[] {
  const { cola, turno } = board;
  if (turno.registros.estado === 'lleno') {
    return [{ key: 'lleno', tone: 'warning', icon: 'alert', text: T.TE28 }, ...counters(pending)];
  }
  const isFresh = ({ clave }: { clave: string }) => {
    const at = seen.get(clave);
    return typeof at === 'number' && now - at < FRESH_MS;
  };
  const pieces: StripPiece[] = [];

  const c1 = pending.c1_esperando.personas;
  if (c1[0]) {
    const text = T.FR5_SHORT(c1[0], c1.length - 1);
    pieces.push({ key: 'c1', tone: 'danger', icon: 'alert', patient: c1[0], text });
  }
  const unclear = pending.por_aclarar_urgente.personas.length;
  if (unclear > 0) {
    pieces.push({ key: 'aclarar', tone: 'danger', icon: 'alert', text: T.FR6_SHORT(unclear) });
  }
  const over = pending.c2_excedida;
  const crossed = new Set(over.avisos.filter(isFresh).map(({ paciente_id }) => paciente_id));
  const single = crossed.size === 1 ? byCode(cola, [...crossed][0]) : undefined;
  if (single) {
    const { paciente_id: patient, objetivo_min, espera_min } = single;
    const limit = objetivo_min * (espera_min > 2 * objetivo_min ? 2 : 1);
    const text = T.FR8_SHORT(patient, limit);
    pieces.push({ key: 'c2-nueva', tone: 'danger', icon: 'clock', patient, text });
  }
  // Whoever is already named is not counted alone right after.
  if (over.personas.length > (single ? 1 : 0)) {
    pieces.push({ key: 'c2', tone: 'danger', icon: 'clock', text: T.FR7(over.personas.length) });
  }
  if (pieces.length > 0) return pieces;

  const { boxes, avisos } = pending.paso_por_registrar;
  if (boxes[0]) {
    const tone = avisos.some(isFresh) && { tone: 'warning' as const };
    return [{ key: 'paso', icon: 'alert', ...tone, text: T.FR14(boxes[0], boxes.length - 1) }];
  }
  return turno.registros.estado === 'sin_llegadas'
    ? [{ key: 'tope', tone: 'warning', icon: 'alert', text: T.TE27 }]
    : [{ key: QUIET, text: T.FR12 }];
}

/** Only how many: for a wall, where whatever does not fit cannot be reached. */
export function counters(pending: Pending): StripPiece[] {
  const c1 = pending.c1_esperando.personas.length;
  const unclear = pending.por_aclarar_urgente.personas.length;
  const c2 = pending.c2_excedida.personas.length;
  return [
    ...(c1 > 0 ? [{ key: 'c1', tone: 'danger' as const, text: T.COUNTERS.c1(c1) }] : []),
    ...(unclear > 0
      ? [{ key: 'aclarar', tone: 'danger' as const, text: T.COUNTERS.unclear(unclear) }]
      : []),
    ...(c2 > 0 ? [{ key: 'c2', tone: 'danger' as const, text: T.COUNTERS.c2(c2) }] : []),
  ];
}

/**
 * What cannot wait, in order: only the first one is read. How many C2 are late goes last, because it
 * is there for hours and would hide what just happened.
 */
export function urgentPieces(input: StripInput): StripPiece[] {
  const { health, board, pending, heardAt, now } = input;
  const people = peoplePieces(input).filter(({ tone }) => tone);
  const pieces = people.filter(({ key }) => key !== 'c2');
  const waiting = pending.pendiente_de_box.personas;
  if (health !== 'terminado') {
    if (board.sistema_camas.estado === 'caido') {
      pieces.push({ key: 'camas', tone: 'danger', icon: 'bed', text: T.CA2 });
    } else if (waiting[0]) {
      const text = T.WITHOUT_ANSWER(waiting[0], waiting.length - 1);
      const patient = waiting.length === 1 && { patient: waiting[0] };
      pieces.push({ key: 'pendientes', tone: 'warning', icon: 'bed', ...patient, text });
    }
  }
  pieces.push(...people.filter(({ key }) => key === 'c2'));
  if (health === 'sin_datos') {
    const text = T.FR4_SHORT(ageLabel(now - heardAt));
    return [{ key: 'estado', tone: 'warning', icon: 'offline', text }, ...pieces];
  }
  if (health === 'no_avanza') {
    const text = T.FR15_SHORT(clockTime(board.reloj.hora));
    return [{ key: 'estado', tone: 'warning', icon: 'alert', text }, ...pieces];
  }
  return pieces;
}

/** What the bed system does, for the wall. */
export function bedsLine({ board, pending, health }: StripInput): {
  text: string;
  tone?: StripTone;
} {
  const { estado, ultimo_box_a_las: last } = board.sistema_camas;
  const waiting = pending.pendiente_de_box.personas.length;
  if (health === 'terminado') return { text: waiting > 0 ? T.TE13_PENDING(waiting) : T.TE13 };
  if (estado === 'caido') return { tone: 'danger', text: T.CA2_SHORT(waiting) };
  if (estado === 'con_fallas') return { text: waiting > 0 ? T.CA3_SHORT(waiting) : T.CA3 };
  return { text: last ? T.CA1(clockTime(last)) : T.CA4 };
}
