import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AssignmentRecord,
  AttemptRecord,
  LogRecord,
  OrderRecord,
  ReceiptRecord,
  Store,
  TurnRecord,
} from '../application/ports.ts';
import type { AssignmentState } from '../domain/types.ts';
import { SCHEMA, SCHEMA_VERSION, UPGRADABLE_VERSIONS } from './schema.ts';

const IN_MEMORY = ':memory:';
/** Las órdenes van en la tabla de recepciones, sin recibo: así conservan su orden entre ellas. */
const NO_RECEIPT = "'null'";
const SQLITE_BUSY = 5;

/** Abre o crea el diario. Con `:memory:` no toca el disco. */
export function openStore(path: string): Store {
  mkdirSync(dirname(path), { recursive: true });
  const lock = path === IN_MEMORY ? null : lockJournal(path);
  const database = new DatabaseSync(path);
  const close = () => {
    database.close();
    lock?.close();
  };
  try {
    prepareDatabase(database);
    return { ...createStore(database), close };
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * Impide que dos servicios usen el mismo diario: al partir, el segundo daría por interrumpidas las
 * solicitudes de box que el primero tiene en curso. Bloquea un archivo aparte para que otras
 * herramientas puedan leer el diario. Si el proceso muere, el sistema operativo lo suelta.
 */
function lockJournal(path: string): DatabaseSync {
  const lock = new DatabaseSync(`${path}-lock`);
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === SQLITE_BUSY) {
      throw new Error('otro servicio ya lo está usando.', { cause: error });
    }
    throw error;
  }
}

function prepareDatabase(database: DatabaseSync): void {
  // Antes que nada: un archivo de otra versión se rechaza sin haberle escrito.
  const version = database.prepare('PRAGMA user_version').get()?.user_version;
  if (version !== 0 && version !== SCHEMA_VERSION && !UPGRADABLE_VERSIONS.has(version)) {
    throw new Error(
      `El diario tiene la versión de esquema ${version} y este servicio usa la ${SCHEMA_VERSION}.`,
    );
  }
  database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  runTransaction(database, () => {
    if (version === 0) database.exec(SCHEMA);
    // También si no cambia: SQLite abre sin quejarse un archivo sin permiso de escritura, y cada
    // cambio fallaría después. Así se sabe al partir.
    database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}

function runTransaction<T>(database: DatabaseSync, work: () => T): T {
  // Fuera del `try`: si ya hay una transacción, falla aquí y no deshace la de afuera.
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    // Ante algunas fallas, como un disco lleno, SQLite ya deshizo la transacción por su cuenta.
    if (database.isTransaction) {
      database.exec('ROLLBACK');
    }
    throw error;
  }
}

function createStore(database: DatabaseSync): Omit<Store, 'close'> {
  const insertTurn = database.prepare(`
    INSERT INTO turns VALUES (
      $id, $source, $createdAt, $lastUsedAt, $startsAt, $clock, $speed, $realTime,
      $scriptPosition, $seed, $bedSystemDown
    )`);
  const updateTurn = database.prepare(`
    UPDATE turns SET
      source = $source, created_at = $createdAt, last_used_at = $lastUsedAt,
      starts_at = $startsAt, clock = $clock, speed = $speed, real_time = $realTime,
      script_position = $scriptPosition, seed = $seed, bed_system_down = $bedSystemDown
    WHERE id = $id`);
  const deleteTurn = database.prepare('DELETE FROM turns WHERE id = ?');
  const selectTurns = database.prepare(`
    SELECT
      id, source, created_at AS createdAt, last_used_at AS lastUsedAt, starts_at AS startsAt,
      clock, speed, real_time AS realTime, script_position AS scriptPosition, seed,
      bed_system_down AS bedSystemDown
    FROM turns ORDER BY created_at, id`);

  const lastReceipt = database.prepare(
    'SELECT coalesce(max(sequence), 0) AS sequence FROM receipts WHERE turn_id = ?',
  );
  const insertReceipt = database.prepare(`
    INSERT INTO receipts VALUES ($turnId, $sequence, $receivedAt, $turnClock, $event, $receipt)`);
  const selectReceipts = database.prepare(`
    SELECT sequence, received_at AS receivedAt, turn_clock AS turnClock, event, receipt
    FROM receipts WHERE turn_id = ? AND receipt <> ${NO_RECEIPT} ORDER BY sequence`);
  const selectOrders = database.prepare(`
    SELECT sequence, received_at AS receivedAt, turn_clock AS turnClock, event
    FROM receipts WHERE turn_id = ? AND receipt = ${NO_RECEIPT} ORDER BY sequence`);

  const logColumns = `
    sequence, type, at, turn_clock AS turnClock, recorded_at AS recordedAt,
    patient_id AS patientId, from_state AS "from", to_state AS "to", detail,
    fact_key AS factKey, corrects`;
  const lastLog = database.prepare(
    'SELECT coalesce(max(sequence), 0) AS sequence FROM log WHERE turn_id = ?',
  );
  const insertLog = database.prepare(`
    INSERT INTO log VALUES (
      $turnId, $sequence, $type, $at, $turnClock, $recordedAt, $patientId, $from, $to, $detail,
      $factKey, $corrects
    )`);
  const selectLog = database.prepare(`
    SELECT ${logColumns} FROM log WHERE turn_id = ? AND sequence > ? ORDER BY sequence LIMIT ?`);
  const selectNewestLog = database.prepare(`
    SELECT ${logColumns} FROM log WHERE turn_id = ? AND sequence < ?
    ORDER BY sequence DESC LIMIT ?`);
  const selectPatientLog = database.prepare(`
    SELECT ${logColumns} FROM log WHERE turn_id = ? AND patient_id = ? ORDER BY sequence`);
  // Una corrección no es un hecho, aunque lleve la clave del que corrige.
  const selectActiveFacts = database.prepare(`
    SELECT fact_key AS factKey, sequence FROM log AS entry
    WHERE turn_id = ? AND fact_key IS NOT NULL AND corrects IS NULL AND NOT EXISTS (
      SELECT 1 FROM log AS correction
      WHERE correction.turn_id = entry.turn_id AND correction.corrects = entry.sequence
    )
    ORDER BY sequence`);

  const saveAssignment = database.prepare(`
    INSERT INTO assignments VALUES (
      $turnId, $key, $patientId, $arrivalId, $state, $rounds, $requestedAt, $requestedInstant,
      $confirmedInstant, $lastSentInstant
    )
    ON CONFLICT DO UPDATE SET
      patient_id = excluded.patient_id, arrival_id = excluded.arrival_id, state = excluded.state,
      rounds = excluded.rounds, requested_at = excluded.requested_at,
      requested_instant = excluded.requested_instant,
      confirmed_instant = excluded.confirmed_instant,
      last_sent_instant = excluded.last_sent_instant`);
  const selectAssignments = database.prepare(`
    SELECT
      key, patient_id AS patientId, arrival_id AS arrivalId, state, rounds,
      requested_at AS requestedAt, requested_instant AS requestedInstant,
      confirmed_instant AS confirmedInstant, last_sent_instant AS lastSentInstant
    FROM assignments WHERE turn_id = ? ORDER BY requested_instant, key`);
  const saveAttempt = database.prepare(`
    INSERT INTO attempts VALUES ($turnId, $key, $round, $attempt, $startedAt, $result, $elapsedMs)
    ON CONFLICT DO UPDATE SET result = excluded.result, elapsed_ms = excluded.elapsed_ms
    WHERE attempts.result IS NULL`);
  const selectAttempts = database.prepare(`
    SELECT key, round, attempt, started_at AS startedAt, result, elapsed_ms AS elapsedMs
    FROM attempts WHERE turn_id = ? ORDER BY key, round, attempt`);

  return {
    transaction: (work) => runTransaction(database, work),

    insertTurn(turn) {
      insertTurn.run(turnParameters(turn));
    },
    updateTurn(turn) {
      if (updateTurn.run(turnParameters(turn)).changes === 0) {
        throw new Error('No se puede actualizar un turno que no está guardado.');
      }
    },
    deleteTurn(turnId) {
      deleteTurn.run(turnId);
    },
    turns: () => selectTurns.all().map(readTurn),

    appendReceipt(turnId, receipt) {
      const sequence = Number(lastReceipt.get(turnId)?.sequence) + 1;
      insertReceipt.run({
        turnId,
        sequence,
        receivedAt: receipt.receivedAt,
        turnClock: receipt.turnClock,
        event: JSON.stringify(receipt.event),
        receipt: JSON.stringify(receipt.receipt),
      });
      return { ...receipt, sequence };
    },
    receipts: (turnId) => selectReceipts.all(turnId).map(readReceipt),
    appendOrder(turnId, { order, receivedAt, turnClock }) {
      const sequence = Number(lastReceipt.get(turnId)?.sequence) + 1;
      const event = JSON.stringify({ order });
      insertReceipt.run({ turnId, sequence, receivedAt, turnClock, event, receipt: 'null' });
      return { sequence, receivedAt, turnClock, order };
    },
    orders: (turnId) => selectOrders.all(turnId).map(readOrder),

    appendLog(turnId, entries) {
      const append = (): LogRecord[] => {
        const last = Number(lastLog.get(turnId)?.sequence);
        return entries.map((entry, index) => {
          const record = { ...entry, sequence: last + index + 1 };
          insertLog.run({ turnId, ...record });
          return record;
        });
      };
      // Suelto también es todo o nada: si una entrada falla, no quedan las anteriores.
      return database.isTransaction ? append() : runTransaction(database, append);
    },
    log: (turnId, after, limit) => selectLog.all(turnId, after, limit).map(readPlain<LogRecord>),
    newestLog: (turnId, before, limit) =>
      selectNewestLog.all(turnId, before, limit).map(readPlain<LogRecord>),
    patientLog: (turnId, patientId) =>
      selectPatientLog.all(turnId, patientId).map(readPlain<LogRecord>),
    activeFacts: (turnId) =>
      new Map(
        selectActiveFacts.all(turnId).map((row) => [String(row.factKey), Number(row.sequence)]),
      ),

    saveAssignment(turnId, assignment) {
      saveAssignment.run({ turnId, ...assignment, state: JSON.stringify(assignment.state) });
    },
    assignments: (turnId) => selectAssignments.all(turnId).map(readAssignment),
    saveAttempt(turnId, attempt) {
      saveAttempt.run({ turnId, ...attempt });
    },
    attempts: (turnId) => selectAttempts.all(turnId).map(readPlain<AttemptRecord>),
  };
}

type Row = ReturnType<ReturnType<DatabaseSync['prepare']>['all']>[number];

/** Para filas cuyas columnas ya son los campos del registro. */
function readPlain<T>(row: Row): T {
  return { ...row } as T;
}

function readJson<T>(value: Row[string] | undefined): T {
  return JSON.parse(String(value)) as T;
}

function turnParameters(turn: TurnRecord) {
  return {
    ...turn,
    realTime: turn.realTime === null ? null : JSON.stringify(turn.realTime),
    bedSystemDown: Number(turn.bedSystemDown),
  };
}

function readTurn(row: Row): TurnRecord {
  return {
    ...readPlain<TurnRecord>(row),
    realTime: row.realTime === null ? null : readJson(row.realTime),
    bedSystemDown: row.bedSystemDown === 1,
  };
}

function readReceipt(row: Row): ReceiptRecord {
  return {
    ...readPlain<ReceiptRecord>(row),
    event: readJson(row.event),
    receipt: readJson(row.receipt),
  };
}

function readOrder({ event, ...row }: Row): OrderRecord {
  return { ...readPlain<OrderRecord>(row), ...readJson<Pick<OrderRecord, 'order'>>(event) };
}

/** Una versión anterior guardaba así el box sin uso, hasta que alguien lo revisara. */
type UnusedBox = { readonly status: 'orphaned'; readonly box: string; readonly usedBox: string };

function readAssignment(row: Row): AssignmentRecord {
  const state = readJson<AssignmentState | UnusedBox>(row.state);
  return {
    ...readPlain<AssignmentRecord>(row),
    state: state.status === 'orphaned' ? { ...state, status: 'closed' } : state,
  };
}
