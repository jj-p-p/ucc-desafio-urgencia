/**
 * Se guarda en `PRAGMA user_version`. Hay que subirla con cualquier cambio de `SCHEMA` o de lo que
 * va dentro de sus columnas JSON, para que un servicio anterior no abra lo que no sabe leer.
 */
export const SCHEMA_VERSION = 2;

/**
 * Versiones que se abren tal cual y quedan marcadas con la actual. La 1 tiene las mismas tablas: solo
 * le faltan las órdenes del tablero, que antes no existían.
 */
export const UPGRADABLE_VERSIONS: ReadonlySet<unknown> = new Set([1]);

/**
 * Disparadores de una tabla de solo agregar.
 *
 * El borrado en cascada corre cuando la fila del turno ya no está: por eso eliminar el turno
 * completo funciona y borrar una fila suelta no. La inserción también se vigila porque
 * `INSERT OR REPLACE` pisa una fila sin activar los disparadores de borrado.
 */
function appendOnly(table: string): string {
  return `
    CREATE TRIGGER ${table}_reject_update BEFORE UPDATE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${table}: solo se puede agregar'); END;

    CREATE TRIGGER ${table}_reject_delete BEFORE DELETE ON ${table}
    WHEN EXISTS (SELECT 1 FROM turns WHERE id = OLD.turn_id)
    BEGIN SELECT RAISE(ABORT, '${table}: solo se puede agregar'); END;

    CREATE TRIGGER ${table}_reject_replace BEFORE INSERT ON ${table}
    WHEN EXISTS (
      SELECT 1 FROM ${table} WHERE turn_id = NEW.turn_id AND sequence = NEW.sequence
    )
    BEGIN SELECT RAISE(ABORT, '${table}: solo se puede agregar'); END;
  `;
}

/**
 * Las horas clínicas son minutos enteros y los instantes, texto ISO 8601. Los valores compuestos
 * van en JSON: ninguna consulta mira dentro de ellos.
 *
 * `WITHOUT ROWID` deja las filas de un turno juntas y sin un segundo identificador por el que
 * reemplazarlas.
 */
export const SCHEMA = `
  CREATE TABLE turns (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    clock INTEGER NOT NULL,
    speed ANY NOT NULL, -- 'real' o un número
    real_time TEXT,
    script_position INTEGER NOT NULL,
    seed REAL NOT NULL, -- el contrato no exige que sea entera
    bed_system_down INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE receipts (
    turn_id TEXT NOT NULL REFERENCES turns (id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    received_at TEXT NOT NULL,
    turn_clock INTEGER NOT NULL,
    event TEXT NOT NULL,
    receipt TEXT NOT NULL,
    PRIMARY KEY (turn_id, sequence)
  ) STRICT, WITHOUT ROWID;
  ${appendOnly('receipts')}

  CREATE TABLE log (
    turn_id TEXT NOT NULL REFERENCES turns (id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    type TEXT NOT NULL,
    at INTEGER NOT NULL,
    turn_clock INTEGER NOT NULL,
    recorded_at TEXT NOT NULL,
    patient_id TEXT,
    from_state TEXT,
    to_state TEXT,
    detail TEXT NOT NULL,
    fact_key TEXT,
    corrects INTEGER,
    PRIMARY KEY (turn_id, sequence)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX log_by_corrected ON log (turn_id, corrects);
  ${appendOnly('log')}
  -- Una llave foránea de la tabla a sí misma haría lo mismo, pero eliminar un turno con miles de
  -- entradas detendría el servicio varios segundos. Como nada se modifica, basta revisar al agregar.
  CREATE TRIGGER log_reject_unknown_correction BEFORE INSERT ON log
  WHEN NEW.corrects IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM log WHERE turn_id = NEW.turn_id AND sequence = NEW.corrects
  )
  BEGIN SELECT RAISE(ABORT, 'log: la entrada que se corrige no existe'); END;

  CREATE TABLE assignments (
    turn_id TEXT NOT NULL REFERENCES turns (id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    patient_id TEXT NOT NULL,
    arrival_id TEXT NOT NULL,
    state TEXT NOT NULL,
    rounds INTEGER NOT NULL,
    requested_at INTEGER NOT NULL,
    requested_instant TEXT NOT NULL,
    confirmed_instant TEXT,
    last_sent_instant TEXT,
    PRIMARY KEY (turn_id, key)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE attempts (
    turn_id TEXT NOT NULL,
    key TEXT NOT NULL,
    round INTEGER NOT NULL,
    attempt INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    result TEXT,
    elapsed_ms REAL, -- el reloj del proceso da fracciones de milisegundo
    PRIMARY KEY (turn_id, key, round, attempt),
    FOREIGN KEY (turn_id, key) REFERENCES assignments (turn_id, key) ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID;
`;
