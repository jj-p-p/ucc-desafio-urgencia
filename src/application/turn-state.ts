import type { Instant, LogType } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { eventWindow, RULES } from '../domain/rules.ts';
import type { Minute, Projection } from '../domain/types.ts';
import { BACKGROUND } from './limits.ts';
import type {
  Annulment,
  AssignmentRecord,
  AttemptRecord,
  LogRecord,
  OrderRecord,
  ReceiptRecord,
  Store,
  TurnRecord,
} from './ports.ts';
import { timeText } from './texts.ts';

/**
 * Todo lo que el servicio sabe de un turno. Nunca se modifica: cada cambio arma otro estado, que
 * reemplaza a este solo si se pudo guardar.
 */
export interface TurnState {
  readonly turn: TurnRecord;
  readonly projection: Projection;
  readonly receipts: readonly ReceiptRecord[];
  readonly orders: readonly OrderRecord[];
  /** Hechos registrados y vigentes: clave -> secuencia en la bitácora. */
  readonly activeFacts: ReadonlyMap<string, number>;
  /** Entradas de la bitácora que dieron un aviso. */
  readonly notices: readonly LogRecord[];
  /** Hora del turno en que se reprodujo por última vez. */
  readonly playedAt: Minute | null;
  /** Por persona, la hora del turno en que se supo de su último box asignado. */
  readonly assignedAt: ReadonlyMap<string, Minute>;
  /** Hora del turno en que el sistema de camas confirmó su último box. */
  readonly lastBoxAt: Minute | null;
  /** Veces que el sistema de camas dejó de responder, en horas del turno. Null si sigue así. */
  readonly outages: ReadonlyArray<{ readonly from: Minute; readonly to: Minute | null }>;
  readonly assignments: ReadonlyMap<string, AssignmentRecord>;
  /** Por clave de asignación, en orden. */
  readonly attempts: ReadonlyMap<string, readonly AttemptRecord[]>;
  readonly bedSystem: BedSystemHealth;
  /**
   * En marcha a 1, 5 o 15 minutos por segundo: en el milisegundo `since` del proceso, el turno
   * marcaba `clock`. No se guarda: tras un reinicio, una reproducción parte en pausa.
   */
  readonly playback: { readonly since: number; readonly clock: Minute } | null;
  /** En vivo: el último hueco que el reloj recuperó de una vez. No se guarda; está en la bitácora. */
  readonly jump: { readonly from: Minute; readonly to: Minute } | null;
}

export interface BedSystemHealth {
  /** Intentos y consultas sin respuesta útil desde el último éxito. */
  readonly failures: number;
  readonly lastSuccessAt: Instant | null;
}

export const BED_SYSTEM_DOWN = 'caido';
export const BED_SYSTEM_UP = 'disponible';

const NOTICE_TYPES: ReadonlySet<LogType> = new Set([
  'evento_rechazado',
  'tiempo_excedido',
  'escalamiento',
  'saturacion',
]);
const NOTICE_STATUSES: ReadonlySet<string | null> = new Set([
  'pendiente_de_box',
  'requiere_revision',
  'box_sin_uso',
  BED_SYSTEM_DOWN,
]);

/** Estado de un conflicto que dejó algo sin guardar: se ve «Por aclarar», no como aviso. */
export const NOT_RECORDED = 'evento_no_registrado';

export function isNotice({ type, from, to }: LogRecord): boolean {
  if (type === 'evento_en_conflicto') return to !== NOT_RECORDED;
  return (
    NOTICE_TYPES.has(type) || (type === 'asignacion' && from !== to && NOTICE_STATUSES.has(to))
  );
}

export function annulmentsIn(orders: readonly OrderRecord[]): OrderRecord<Annulment>[] {
  return orders.filter(
    (record): record is OrderRecord<Annulment> => record.order.type === 'annulment',
  );
}

/** A las 24 horas, o después si se extendió. */
export function endOf({ projection }: Pick<TurnState, 'projection'>): Minute {
  return projection.window.to;
}

/** Desde aquí nada parte solo ni se registra a la hora del turno: solo se completa lo ocurrido. */
export function hasEnded(state: TurnState): boolean {
  return state.turn.clock >= endOf(state);
}

/** Hora del fin para las frases, o null si el turno sigue. */
export function endedAt(state: TurnState): string | null {
  return hasEnded(state) ? timeText(endOf(state), state.turn.clock) : null;
}

export function isRunning({ turn, playback }: TurnState): boolean {
  return playback !== null || turn.realTime !== null;
}

const AWAITING_ANSWER: ReadonlySet<string> = new Set(['solicitando', 'pendiente_de_box']);

/** Lo que se deduce de la bitácora: así vale lo mismo antes y después de un reinicio. */
export function withEntry(state: TurnState, entry: LogRecord): TurnState {
  const { type, patientId, from, to, turnClock } = entry;
  const notices = isNotice(entry) ? [...state.notices, entry] : state.notices;
  const isAssigned = type === 'asignacion' && patientId !== null && to === 'asignado';
  const assignedAt = isAssigned
    ? new Map(state.assignedAt).set(patientId, turnClock)
    : state.assignedAt;
  // Al anular un paso, la solicitud vuelve a tener su box sin que el sistema lo confirme otra vez.
  const isConfirmed = isAssigned && from !== null && AWAITING_ANSWER.has(from);
  const lastBoxAt = isConfirmed ? turnClock : state.lastBoxAt;
  const playedAt = type === 'reloj' && to === 'en_marcha' ? turnClock : state.playedAt;
  const outages = outagesWith(state.outages, entry);
  return { ...state, notices, assignedAt, lastBoxAt, playedAt, outages };
}

function outagesWith(
  outages: TurnState['outages'],
  { type, patientId, to, turnClock }: LogRecord,
): TurnState['outages'] {
  if (type !== 'asignacion' || patientId !== null) return outages;
  if (to === BED_SYSTEM_DOWN) return [...outages, { from: turnClock, to: null }];
  return outages.map((outage) => (outage.to === null ? { ...outage, to: turnClock } : outage));
}

export function newTurnState(turn: TurnRecord): TurnState {
  return {
    turn,
    projection: engine.empty(RULES, eventWindow(turn.startsAt)),
    receipts: [],
    orders: [],
    activeFacts: new Map(),
    notices: [],
    playedAt: null,
    assignedAt: new Map(),
    lastBoxAt: null,
    outages: [],
    assignments: new Map(),
    attempts: new Map(),
    bedSystem: { failures: 0, lastSuccessAt: null },
    playback: null,
    jump: null,
  };
}

export function loadTurnState(store: Store, turn: TurnRecord): TurnState {
  const receipts = store.receipts(turn.id);
  const orders = store.orders(turn.id);
  let state = newTurnState(turn);
  let lastBedSystemEntry: LogRecord | null = null;
  for (const entry of store.log(turn.id, 0, Number.MAX_SAFE_INTEGER)) {
    state = withEntry(state, entry);
    if (entry.type === 'asignacion' && entry.patientId === null) lastBedSystemEntry = entry;
  }
  const attempts = store.attempts(turn.id);
  return {
    ...state,
    projection: loadProjection(turn, receipts, orders),
    receipts,
    orders,
    activeFacts: store.activeFacts(turn.id),
    assignments: new Map(store.assignments(turn.id).map((record) => [record.key, record])),
    attempts: Map.groupBy(attempts, ({ key }) => key),
    bedSystem: loadBedSystem(attempts, lastBedSystemEntry),
  };
}

function loadProjection(
  turn: TurnRecord,
  receipts: readonly ReceiptRecord[],
  orders: readonly OrderRecord[],
): Projection {
  const { from, to: firstEnd } = eventWindow(turn.startsAt);
  const extensions = orders.flatMap(({ sequence, order }) =>
    order.type === 'extension' ? [{ sequence, to: order.to }] : [],
  );
  const endWhen = (received: number) =>
    extensions.findLast(({ sequence }) => sequence < received)?.to ?? firstEnd;
  const known = new Set<string>();
  const missed = receipts.flatMap(({ sequence, event: { id, at } }) => {
    const isFirst = !known.has(id);
    known.add(id);
    return isFirst && at > endWhen(sequence) ? [id] : [];
  });
  return engine.project(
    RULES,
    { from, to: extensions.at(-1)?.to ?? firstEnd },
    receipts.map(({ event }) => event),
    annulmentsIn(orders).map(({ order }) => order.eventId),
    missed,
  );
}

/**
 * Las consultas de `GET /estado` no se guardan, así que la cuenta puede quedar corta o larga. Si el
 * sistema de camas estaba dado por caído lo dice la bitácora: sin esa entrada la cuenta queda bajo
 * el tope, para que la próxima falla dé el aviso.
 */
function loadBedSystem(
  attempts: readonly AttemptRecord[],
  lastEntry: LogRecord | null,
): BedSystemHealth {
  const cameBackAt = lastEntry?.to === BED_SYSTEM_UP ? Date.parse(lastEntry.recordedAt) : null;
  let failures = 0;
  let lastSuccessAt = cameBackAt;
  // Cuenta cuándo terminó cada intento: varias rondas pueden ir a la vez.
  const byEnd = attempts
    .map(({ result, startedAt, elapsedMs }) => ({
      result,
      endedAt: Date.parse(startedAt) + (elapsedMs ?? 0),
    }))
    .sort((a, b) => a.endedAt - b.endedAt);
  for (const { result, endedAt } of byEnd) {
    if (cameBackAt !== null && endedAt <= cameBackAt) continue;
    if (result === 'asignado') {
      failures = 0;
      lastSuccessAt = endedAt;
    } else if (isBedSystemFailure(result)) {
      failures += 1;
    }
  }
  const { downAfterFailures } = BACKGROUND;
  return {
    failures:
      lastEntry?.to === BED_SYSTEM_DOWN
        ? Math.max(failures, downAfterFailures)
        : Math.min(failures, downAfterFailures - 1),
    lastSuccessAt: lastSuccessAt === null ? null : new Date(lastSuccessAt).toISOString(),
  };
}

/** Un rechazo no cuenta: el sistema de camas respondió, aunque no lo que se quería. */
export function isBedSystemFailure(result: AttemptRecord['result']): boolean {
  return (
    result === 'no_disponible' ||
    result === 'tiempo_agotado' ||
    result === 'error_de_red' ||
    result === 'respuesta_invalida'
  );
}
