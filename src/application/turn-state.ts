import type { Instant, LogType } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { eventWindow, RULES, TURN_MINUTES } from '../domain/rules.ts';
import type { Minute, Projection } from '../domain/types.ts';
import { BACKGROUND } from './limits.ts';
import type {
  AssignmentRecord,
  AttemptRecord,
  LogRecord,
  ReceiptRecord,
  Store,
  TurnRecord,
} from './ports.ts';

/**
 * Todo lo que el servicio sabe de un turno. Nunca se modifica: cada cambio arma otro estado, que
 * reemplaza a este solo si se pudo guardar.
 */
export interface TurnState {
  readonly turn: TurnRecord;
  readonly projection: Projection;
  readonly receipts: readonly ReceiptRecord[];
  /** Hechos registrados y vigentes: clave -> secuencia en la bitácora. */
  readonly activeFacts: ReadonlyMap<string, number>;
  /** Entradas de la bitácora que dieron un aviso. */
  readonly notices: readonly LogRecord[];
  readonly assignments: ReadonlyMap<string, AssignmentRecord>;
  /** Por clave de asignación, en orden. */
  readonly attempts: ReadonlyMap<string, readonly AttemptRecord[]>;
  readonly bedSystem: BedSystemHealth;
  /**
   * En marcha a 1, 5 o 15 minutos por segundo: en el milisegundo `since` del proceso, el turno
   * marcaba `clock`. No se guarda: tras un reinicio, una reproducción parte en pausa.
   */
  readonly playback: { readonly since: number; readonly clock: Minute } | null;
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
  'evento_en_conflicto',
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

export function isNotice({ type, from, to }: LogRecord): boolean {
  return (
    NOTICE_TYPES.has(type) || (type === 'asignacion' && from !== to && NOTICE_STATUSES.has(to))
  );
}

export function endOf(turn: TurnRecord): Minute {
  return turn.startsAt + TURN_MINUTES;
}

export function isRunning({ turn, playback }: TurnState): boolean {
  return playback !== null || turn.realTime !== null;
}

export function newTurnState(turn: TurnRecord): TurnState {
  return {
    turn,
    projection: engine.empty(RULES, eventWindow(turn.startsAt)),
    receipts: [],
    activeFacts: new Map(),
    notices: [],
    assignments: new Map(),
    attempts: new Map(),
    bedSystem: { failures: 0, lastSuccessAt: null },
    playback: null,
  };
}

export function loadTurnState(store: Store, turn: TurnRecord): TurnState {
  const receipts = store.receipts(turn.id);
  const notices: LogRecord[] = [];
  let lastBedSystemEntry: LogRecord | null = null;
  for (const entry of store.log(turn.id, 0, Number.MAX_SAFE_INTEGER)) {
    if (isNotice(entry)) notices.push(entry);
    if (entry.type === 'asignacion' && entry.patientId === null) lastBedSystemEntry = entry;
  }
  const attempts = store.attempts(turn.id);
  return {
    ...newTurnState(turn),
    projection: engine.project(
      RULES,
      eventWindow(turn.startsAt),
      receipts.map(({ event }) => event),
    ),
    receipts,
    activeFacts: store.activeFacts(turn.id),
    notices,
    assignments: new Map(store.assignments(turn.id).map((record) => [record.key, record])),
    attempts: Map.groupBy(attempts, ({ key }) => key),
    bedSystem: loadBedSystem(attempts, lastBedSystemEntry),
  };
}

/**
 * Las consultas de `GET /estado` no se guardan, así que la cuenta puede quedar corta. Lo que no
 * puede perderse es si el sistema de camas estaba dado por caído: eso lo dice la bitácora.
 */
function loadBedSystem(
  attempts: readonly AttemptRecord[],
  lastEntry: LogRecord | null,
): BedSystemHealth {
  const cameBackAt = lastEntry?.to === BED_SYSTEM_UP ? lastEntry.recordedAt : null;
  let failures = 0;
  let lastSuccessAt = cameBackAt;
  const byTime = attempts.toSorted((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  for (const { result, startedAt } of byTime) {
    if (cameBackAt !== null && startedAt <= cameBackAt) continue;
    if (result === 'asignado') {
      failures = 0;
      lastSuccessAt = startedAt;
    } else if (isBedSystemFailure(result)) {
      failures += 1;
    }
  }
  if (lastEntry?.to === BED_SYSTEM_DOWN) {
    failures = Math.max(failures, BACKGROUND.downAfterFailures);
  }
  return { failures, lastSuccessAt };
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
