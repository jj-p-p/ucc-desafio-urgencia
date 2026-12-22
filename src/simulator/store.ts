import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chooseBox, type GivenBox } from './choose-box.ts';
import type { BoxUse, StateBody } from './types.ts';

const NO_USE: BoxUse = { occupied: [], released: [] };

/** `position` es el orden en que se asignó dentro del espacio; null si aún no tiene box. */
const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    seed REAL NOT NULL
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
`;

/** Antes el box no se guardaba: salía de la posición. Quien ya tenía uno conserva el mismo. */
const ADD_BOXES = `
  BEGIN IMMEDIATE;
  ALTER TABLE keys ADD COLUMN box TEXT;
  UPDATE keys SET box = 'BOX-' || ((position - 1) % 8 + 1) WHERE position IS NOT NULL;
  COMMIT;
`;

export interface SimulatorStore {
  /** Si el espacio ya existe conserva su semilla y sus asignaciones. */
  createSpace(id: string, seed: number): void;
  removeSpace(id: string): void;
  /** Null si el espacio no existe. */
  seedOf(spaceId: string): number | null;
  /** Número de este intento de la clave, desde 1. Null si la clave ya es de otro paciente. */
  registerAttempt(spaceId: string, key: string, patientId: string): number | null;
  /** Box de una clave ya registrada. Repetirlo devuelve el mismo, aunque los boxes cambien. */
  reserve(spaceId: string, key: string, use?: BoxUse): string;
  /** En el orden en que se asignaron. */
  assignments(spaceId: string): StateBody['asignaciones'];
  close(): void;
}

export function openSimulatorStore(path: string): SimulatorStore {
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  try {
    database.exec(SCHEMA);
    const columns = database.prepare("SELECT name FROM pragma_table_info('keys')").all();
    if (!columns.some(({ name }) => name === 'box')) database.exec(ADD_BOXES);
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
    SELECT patient_id, key, box FROM keys
    WHERE space_id = ? AND position IS NOT NULL
    ORDER BY position
  `);

  const assigned = (spaceId: string) =>
    selectAssigned.all(spaceId) as unknown as (GivenBox & { readonly patient_id: string })[];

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
    reserve(spaceId, key, use = NO_USE) {
      const given = assigned(spaceId);
      const known = given.find((row) => row.key === key);
      if (known) return known.box;
      const box = chooseBox(given, use);
      giveBox.run({ space: spaceId, key, box });
      return box;
    },
    assignments: (spaceId) =>
      assigned(spaceId).map((row) => ({
        paciente_id: row.patient_id,
        clave: row.key,
        box: row.box,
      })),
    close() {
      database.close();
    },
  };
}
