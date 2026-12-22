import type { Board, LocalDateTime, QueueRow, UnresolvedRow } from '../../../src/contract.ts';
import { minutesBetween } from './format.ts';

/** Something that interrupts. A key this screen had not seen triggers the notice. */
export interface PendingNotice {
  clave: string;
  paciente_id: string;
}

export interface PendingGroup {
  /** Codes in the order of their list. The count is its length; filtering is looking here. */
  personas: string[];
  avisos: PendingNotice[];
}

/** One entry per box, in the same order: `personas` are those registered by mistake. */
export interface BoxGroup extends PendingGroup {
  boxes: string[];
}

export type Pending = ReturnType<typeof pendingOf>;

const codes = (rows: readonly { paciente_id: string }[]) => [
  ...new Set(rows.map((row) => row.paciente_id)),
];

const group = (rows: readonly { paciente_id: string }[], avisos: PendingNotice[] = []) => ({
  personas: codes(rows),
  avisos,
});

export const isUrgent = (row: UnresolvedRow) => row.categoria !== null && row.categoria <= 2;

/** `visita` changes with every annulment, so it would warn twice about the same wait. */
const waitKey = (row: QueueRow) => `${row.paciente_id}:${row.hora_triage}`;

/**
 * Who is waiting for what. Tabs, strip, filters, card and wall screen all read their numbers from
 * here, so a number and the list it opens cannot disagree. Groups overlap: an overdue C2 with a box
 * is in four of them.
 */
export function pendingOf(board: Board) {
  const { cola, por_aclarar, esperando_triage, boxes, en_atencion } = board;
  const urgent = por_aclarar.filter(isUrgent);
  const listed = new Set(codes(por_aclarar));
  const c1 = cola.filter((row) => row.categoria_triage === 1);
  const c2 = cola.filter((row) => row.categoria_triage === 2 && row.excedido_min > 0);
  const occupied = new Set(
    boxes.filter((box) => box.en_atencion.length > 0).flatMap((box) => box.asignado_a),
  );
  const requests = (keep: (request: NonNullable<QueueRow['asignacion']>) => boolean) =>
    cola.flatMap((row) =>
      row.asignacion && keep(row.asignacion) ? [{ ...row, asignacion: row.asignacion }] : [],
    );
  const withBox = requests(({ estado }) => estado === 'asignado');
  const review = requests(({ estado }) => estado === 'requiere_revision');
  const pending = requests(({ pendiente_desde }) => pendiente_desde !== null);
  const missing = boxes.flatMap(({ box, paso_por_registrar }) =>
    paso_por_registrar ? [{ box, ...paso_por_registrar }] : [],
  );
  const unused = boxes.flatMap(({ box, sin_uso }) => sin_uso.map((entry) => ({ box, ...entry })));

  return {
    c1_y_c2: group(cola.filter((row) => row.categoria_triage <= 2)),
    c1_esperando: group(
      c1,
      c1.map((row) => ({ clave: `c1:${waitKey(row)}`, paciente_id: row.paciente_id })),
    ),
    por_aclarar_urgente: group(
      urgent,
      urgent.map(({ paciente_id, causa, categoria, eventos }) => ({
        clave: ['aclarar', paciente_id, causa, categoria, eventos[0]].join(':'),
        paciente_id,
      })),
    ),
    c2_excedida: group(
      c2,
      c2.flatMap((row) => {
        const { paciente_id } = row;
        const first = { clave: `c2:${waitKey(row)}:1`, paciente_id };
        return row.espera_min > 2 * row.objetivo_min
          ? [first, { clave: `c2:${waitKey(row)}:2`, paciente_id }]
          : [first];
      }),
    ),
    paso_por_registrar: {
      personas: missing.map(({ paciente_id }) => paciente_id),
      avisos: missing.map(({ paciente_id, evento }) => ({ clave: `paso:${evento}`, paciente_id })),
      boxes: missing.map(({ box }) => box),
    } satisfies BoxGroup,
    por_revisar: group(
      review,
      review.map(({ paciente_id, asignacion }) => ({
        clave: `revisar:${asignacion.clave}`,
        paciente_id,
      })),
    ),
    pendiente_de_box: group(
      pending,
      pending
        .filter((row) => row.categoria_triage <= 3)
        .map(({ paciente_id, asignacion }) => ({
          clave: `pendiente:${asignacion.clave}`,
          paciente_id,
        })),
    ),
    con_box: group(
      withBox,
      withBox.map(({ paciente_id, asignacion }) => ({
        clave: `box:${asignacion.clave}:${asignacion.box}`,
        paciente_id,
      })),
    ),
    con_box_ocupado: group(withBox.filter((row) => occupied.has(row.paciente_id))),
    sin_triage: group(esperando_triage.filter(({ paciente_id }) => !listed.has(paciente_id))),
    por_aclarar: group(por_aclarar.filter((row) => !isUrgent(row))),
    excedidos: group(cola.filter((row) => row.excedido_min > 0)),
    en_atencion: group(en_atencion),
    box_sin_uso: {
      personas: unused.map(({ paciente_id }) => paciente_id),
      avisos: [],
      boxes: unused.map(({ box }) => box),
    } satisfies BoxGroup,
  };
}

/** Everyone the Triage view shows, once each, plus every box step nobody has registered. */
export function triageCount(pending: Pending): number {
  const people = new Set([
    ...pending.sin_triage.personas,
    ...pending.por_aclarar_urgente.personas,
    ...pending.por_aclarar.personas,
  ]);
  return people.size + pending.paso_por_registrar.boxes.length;
}

/** Everyone still waiting or misplaced, once each: who an ended turn leaves behind. */
export function waitingCount(board: Board): number {
  return new Set([
    ...codes(board.cola),
    ...codes(board.esperando_triage),
    ...codes(board.por_aclarar),
  ]).size;
}

export type TurnNotice =
  | { tipo: 'salto'; clave: string; desde: LocalDateTime; hasta: LocalDateTime }
  | { tipo: 'termina_pronto'; clave: string; fin: LocalDateTime }
  | { tipo: 'sin_llegadas' | 'lleno'; clave: string }
  /** Informs only: arrivals are still accepted. */
  | { tipo: 'por_llenarse'; clave: null; quedan: number };

const ENDING_SOON_MIN = 60;
const JUMP_SHOWN_MIN = 60;

/** Notices about the turn itself, in order. They name nobody and are not part of any count. */
export function turnNoticesOf({ reloj, turno }: Board): TurnNotice[] {
  const notices: TurnNotice[] = [];
  const { salto } = reloj;
  if (salto && minutesBetween(salto.hasta, reloj.hora) <= JUMP_SHOWN_MIN) {
    notices.push({ tipo: 'salto', clave: `salto:${salto.desde}:${salto.hasta}`, ...salto });
  }
  const left = minutesBetween(reloj.hora, reloj.fin);
  if (turno.datos !== 'en_vivo' && left > 0 && left <= ENDING_SOON_MIN) {
    notices.push({ tipo: 'termina_pronto', clave: `fin:${reloj.fin}`, fin: reloj.fin });
  }
  const { estado, quedan } = turno.registros;
  if (estado === 'sin_llegadas' || estado === 'lleno') {
    notices.push({ tipo: estado, clave: `tope:${estado}` });
  }
  if (estado === 'por_llenarse') notices.push({ tipo: estado, clave: null, quedan });
  return notices;
}
