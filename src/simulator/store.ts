import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  boxRecord,
  type GivenBox,
  type KeptMovement,
  type Occupant,
  occupantsOf,
} from './boxes.ts';
import { chooseBox } from './choose-box.ts';
import type { Movement, StateBody } from './types.ts';

/**
 * `heard` es la secuencia del último movimiento recibido: lo que se repite no vuelve a contar. Un
 * movimiento anulado se borra: es la memoria de quién está dónde, no un historial.
 *
 * `position` es el orden en que se asignó dentro del espacio; null si aún no tiene box. */
const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    seed REAL NOT NULL,
    heard INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE IF NOT EXISTS keys (
    space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    patient_id TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    position INTEGER,
    box TEXT,
    PRIMARY KEY (space_id, key),
    UNIQUE (space_id, position)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS movements (
    space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    patient_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    box TEXT, -- null si salió
    after_position INTEGER NOT NULL,
    PRIMARY KEY (space_id, id)
  ) STRICT;
`;

/** Antes el box no se guardaba: salía de la posición. Quien ya tenía uno conserva el mismo. */
const ADD_BOXES = `
  BEGIN IMMEDIATE;
  ALTER TABLE keys ADD COLUMN box TEXT;
  UPDATE keys SET box = 'BOX-' || ((position - 1) % 8 + 1) WHERE position IS NOT NULL;
  COMMIT;
`;

const ADD_HEARD = 'ALTER TABLE spaces ADD COLUMN heard INTEGER NOT NULL DEFAULT 0';

export interface SimulatorStore {
  /** Si el espacio ya existe conserva su semilla y sus asignaciones. */
  createSpace(id: string, seed: number): void;
  removeSpace(id: string): void;
  /** Null si el espacio no existe. */
  seedOf(spaceId: string): number | null;
  /** Número de este intento de la clave, desde 1. Null si la clave ya es de otro paciente. */
  registerAttempt(spaceId: string, key: string, patientId: string): number | null;
  /** Box de una clave ya registrada. Repetirlo devuelve el mismo, aunque los boxes cambien. */
  reserve(spaceId: string, key: string): string;
  /** Secuencia del último movimiento recibido, o 0. Null si el espacio no existe. */
  lastHeard(spaceId: string): number | null;
  /** Todos o ninguno. Los que ya había recibido no hacen nada. */
  hear(spaceId: string, movements: readonly Movement[]): void;
  /** Quién está en cada box, por lo que ha recibido. */
  occupants(spaceId: string): Occupant[];
  /** En el orden en que se asignaron. */
  assignments(spaceId: string): StateBody['asignaciones'];
  close(): void;
}

export function openSimulatorStore(path: string): SimulatorStore {
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  try {
    database.exec(SCHEMA);
    const hasColumn = (table: string, column: string) =>
      database.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column) !==
      undefined;
    if (!hasColumn('keys', 'box')) database.exec(ADD_BOXES);
    if (!hasColumn('spaces', 'heard')) database.exec(ADD_HEARD);
  } catch (error) {
    database.close();
    throw error;
  }

  const insertSpace = database.prepare('INSERT OR IGNORE INTO spaces (id, seed) VALUES (?, ?)');
  const deleteSpace = database.prepare('DELETE FROM spaces WHERE id = ?');
  const selectSeed = database.prepare('SELECT seed FROM spaces WHERE id = ?');
  const countAttempt = database.prepare(`
    INSERT INTO keys (space_id, key, patient_id, attempts) VALUES (?, ?, ?, 1)
    ON CONFLICT (space_id, key) DO UPDATE SET attempts = attempts + 1
      WHERE patient_id = excluded.patient_id
    RETURNING attempts
  `);
  const giveBox = database.prepare(`
    UPDATE keys SET
      box = :box,
      position = (SELECT coalesce(max(position), 0) + 1 FROM keys WHERE space_id = :space)
    WHERE space_id = :space AND key = :key
  `);
  const selectAssigned = database.prepare(`
    SELECT patient_id AS patientId, key, box, position FROM keys
    WHERE space_id = ? AND position IS NOT NULL
    ORDER BY position
  `);

  const selectHeard = database.prepare('SELECT heard FROM spaces WHERE id = ?');
  const updateHeard = database.prepare('UPDATE spaces SET heard = ? WHERE id = ?');
  const insertMovement = database.prepare(`
    INSERT INTO movements VALUES (
      :space, :id, :sequence, :patientId, :at, :box,
      (SELECT coalesce(max(position), 0) FROM keys WHERE space_id = :space)
    )
  `);
  const deleteMovement = database.prepare('DELETE FROM movements WHERE space_id = ? AND id = ?');
  const selectMovements = database.prepare(`
    SELECT patient_id AS patientId, box, after_position AS afterPosition FROM movements
    WHERE space_id = ?
    ORDER BY at, sequence
  `);

  const assigned = (spaceId: string) => selectAssigned.all(spaceId) as unknown as GivenBox[];
  const kept = (spaceId: string) => selectMovements.all(spaceId) as unknown as KeptMovement[];
  const heardBy = (spaceId: string) =>
    (selectHeard.get(spaceId) as { heard: number } | undefined)?.heard ?? null;

  return {
    createSpace(id, seed) {
      insertSpace.run(id, seed);
    },
    removeSpace(id) {
      deleteSpace.run(id);
    },
    seedOf(spaceId) {
      const row = selectSeed.get(spaceId) as { seed: number } | undefined;
      return row?.seed ?? null;
    },
    registerAttempt(spaceId, key, patientId) {
      const row = countAttempt.get(spaceId, key, patientId) as { attempts: number } | undefined;
      return row?.attempts ?? null;
    },
    reserve(spaceId, key) {
      const given = assigned(spaceId);
      const known = given.find((row) => row.key === key);
      if (known) return known.box;
      const box = chooseBox(boxRecord(given, kept(spaceId)));
      giveBox.run({ space: spaceId, key, box });
      return box;
    },
    lastHeard: heardBy,
    hear(spaceId, movements) {
      const heard = heardBy(spaceId) ?? Infinity;
      const added = movements.filter(({ sequence }) => sequence > heard);
      const last = added.at(-1);
      if (!last) return;
      database.exec('BEGIN IMMEDIATE');
      try {
        for (const movement of added) {
          const { kind, id, sequence } = movement;
          deleteMovement.run(spaceId, id);
          if (kind === 'annulled') continue;
          const { patientId, at } = movement;
          const box = kind === 'entered' ? movement.box : null;
          insertMovement.run({ space: spaceId, id, sequence, patientId, at, box });
        }
        updateHeard.run(last.sequence, spaceId);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    occupants: (spaceId) => occupantsOf(kept(spaceId)),
    assignments: (spaceId) =>
      assigned(spaceId).map((row) => ({
        paciente_id: row.patientId,
        clave: row.key,
        box: row.box,
      })),
    close() {
      database.close();
    },
  };
}
