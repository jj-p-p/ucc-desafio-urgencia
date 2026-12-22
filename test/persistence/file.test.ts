import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Store } from '../../src/application/ports.ts';
import { openStore } from '../../src/persistence/store.ts';
import { contents, fillTurn, logEntry, receipt, turn } from './records.ts';

let directory: string;
let path: string;
const opened: Array<{ close(): void }> = [];

function open(file = path): Store {
  const store = openStore(file);
  opened.push(store);
  return store;
}

/** Conexión aparte, como la de alguien que abre el archivo con otra herramienta. */
function openDirectly(): DatabaseSync {
  const database = new DatabaseSync(path);
  opened.push(database);
  return database;
}

function close(resource: { close(): void }): void {
  opened.splice(opened.indexOf(resource), 1);
  resource.close();
}

function objectNames(database: DatabaseSync): unknown[] {
  return database
    .prepare('SELECT name FROM sqlite_schema')
    .all()
    .map((row) => row.name);
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'urgencia-diario-'));
  path = join(directory, 'diario.sqlite');
});

afterEach(() => {
  for (const resource of opened.splice(0)) {
    resource.close();
  }
  // En Windows esto falla si queda el archivo abierto: también comprueba que se cerró.
  rmSync(directory, { recursive: true });
});

describe('archivo', () => {
  test('crea las carpetas que falten', () => {
    path = join(directory, 'una', 'dos', 'diario.sqlite');
    const store = open();
    store.insertTurn(turn());
    expect(store.turns()).toEqual([turn()]);
  });

  test('al reabrirlo está todo y la numeración sigue', () => {
    const first = open();
    fillTurn(first, 'a');
    fillTurn(first, 'b');
    const saved = contents(first, 'a');
    close(first);

    const second = open();
    expect(contents(second, 'a')).toEqual(saved);
    expect(second.turns().map((stored) => stored.id)).toEqual(['a', 'b']);
    expect(second.appendReceipt('a', receipt('EV-2')).sequence).toBe(3);
    expect(second.appendLog('a', [logEntry()])[0]?.sequence).toBe(3);
  });

  test('al reabrirlo no aparece nada de una transacción que falló', () => {
    const first = open();
    fillTurn(first, 'a');
    const saved = contents(first, 'a');
    expect(() =>
      first.transaction(() => {
        first.appendReceipt('a', receipt('EV-2'));
        fillTurn(first, 'b');
        throw new Error('falla a propósito');
      }),
    ).toThrow();
    close(first);

    const second = open();
    expect(contents(second, 'a')).toEqual(saved);
    expect(second.turns()).toHaveLength(1);
  });

  test('un corte sin cierre conserva lo confirmado y descarta lo que estaba a medias', () => {
    const running = open();
    fillTurn(running, 'a');
    const saved = contents(running, 'a');
    const copy = join(directory, 'copia.sqlite');
    running.transaction(() => {
      running.appendReceipt('a', receipt('EV-2'));
      // Lo que habría en el disco si el proceso muriera justo aquí.
      copyFileSync(path, copy);
      copyFileSync(`${path}-wal`, `${copy}-wal`);
    });
    expect(contents(open(copy), 'a')).toEqual(saved);
  });

  test('cada transacción espera al disco: lo confirmado sobrevive a un corte de energía', () => {
    const exec = vi.spyOn(DatabaseSync.prototype, 'exec');
    open();
    // Es un ajuste de cada conexión: no se puede leer desde otra.
    const call = exec.mock.calls.findIndex(([sql]) => sql.includes('synchronous'));
    const connection = exec.mock.contexts[call] as DatabaseSync;
    const full = 2;
    expect(connection.prepare('PRAGMA synchronous').get()?.synchronous).toBe(full);
  });

  test('dos servicios no pueden abrir el mismo diario a la vez', () => {
    const first = open();
    expect(() => openStore(path)).toThrow('otro servicio ya lo está usando');
    fillTurn(first, 'a');
    close(first);
    expect(open().turns()).toHaveLength(1);
  });

  // Al administrador de Linux los permisos no lo detienen.
  test.skipIf(process.getuid?.() === 0)(
    'uno sin permiso de escritura se rechaza al abrirlo, no al primer cambio',
    () => {
      close(open());
      chmodSync(path, 0o444);
      try {
        expect(() => open()).toThrow('readonly');
      } finally {
        // Windows no borra un archivo de solo lectura.
        chmodSync(path, 0o666);
      }
    },
  );

  test('otra conexión puede leer mientras el servicio escribe', () => {
    const store = open();
    store.insertTurn(turn());
    const reader = openDirectly();
    store.transaction(() => {
      store.appendReceipt('turno-a', receipt('EV-1'));
      expect(reader.prepare('SELECT count(*) AS n FROM receipts').get()?.n).toBe(0);
    });
    expect(reader.prepare('SELECT count(*) AS n FROM receipts').get()?.n).toBe(1);
  });

  test('si SQLite deshizo la transacción por su cuenta, llega el error original', () => {
    const store = open();
    openDirectly().exec(`
      CREATE TRIGGER full_disk BEFORE INSERT ON turns WHEN NEW.id = 'b'
      BEGIN SELECT RAISE(ROLLBACK, 'disco lleno'); END`);
    expect(() =>
      store.transaction(() => {
        store.insertTurn(turn({ id: 'a' }));
        store.insertTurn(turn({ id: 'b' }));
      }),
    ).toThrow('disco lleno');
    expect(store.turns()).toEqual([]);
  });
});

describe('diario inmutable, con SQL directo', () => {
  let store: Store;
  let database: DatabaseSync;
  let saved: ReturnType<typeof contents>;

  beforeEach(() => {
    store = open();
    fillTurn(store, 'a');
    saved = contents(store, 'a');
    database = openDirectly();
  });

  test.each([
    "UPDATE receipts SET event = '{}'",
    'UPDATE receipts SET sequence = 5',
    'DELETE FROM receipts',
    "INSERT OR REPLACE INTO receipts VALUES ('a', 1, 'x', 0, '{}', '{}')",
    "INSERT INTO receipts VALUES ('a', 1, 'x', 0, '{}', '{}') ON CONFLICT DO UPDATE SET event = 'x'",
    "UPDATE log SET detail = 'otro'",
    'UPDATE log SET corrects = NULL WHERE sequence = 2',
    'DELETE FROM log WHERE sequence = 2',
    "INSERT OR REPLACE INTO log VALUES ('a', 2, 'reloj', 0, 0, 'x', NULL, NULL, NULL, 'x', NULL, NULL)",
  ])('%s se rechaza', (sql) => {
    expect(() => database.exec(sql)).toThrow('solo se puede agregar');
    expect(contents(store, 'a')).toEqual(saved);
  });

  test('un turno con historia no puede cambiar de identificador', () => {
    expect(() => database.exec("UPDATE turns SET id = 'z'")).toThrow('FOREIGN KEY');
    expect(contents(store, 'a')).toEqual(saved);
  });
});

describe('eliminar un turno', () => {
  test('no deja filas suyas en ninguna tabla ni toca los demás', () => {
    const store = open();
    fillTurn(store, 'a');
    fillTurn(store, 'b');
    const other = contents(store, 'b');
    store.deleteTurn('a');

    const database = openDirectly();
    const tables = database
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .all()
      .map((row) => String(row.name));
    expect(tables.toSorted()).toEqual(['assignments', 'attempts', 'log', 'receipts', 'turns']);
    for (const table of tables) {
      const column = table === 'turns' ? 'id' : 'turn_id';
      const owners = database.prepare(`SELECT DISTINCT ${column} AS owner FROM ${table}`).all();
      expect(
        owners.map((row) => row.owner),
        table,
      ).toEqual(['b']);
    }
    expect(contents(store, 'b')).toEqual(other);
  });

  test('con uno grande, ni leer sus hechos ni eliminarlo detiene el servicio', () => {
    const store = open();
    store.insertTurn(turn());
    const entries = Array.from({ length: 6_000 }, (_, index) => logEntry({ factKey: `h${index}` }));
    const elapsed = (work: () => void) => {
      const start = performance.now();
      work();
      return performance.now() - start;
    };
    const writing = elapsed(() => store.appendLog('turno-a', entries));
    const reading = elapsed(() => store.activeFacts('turno-a'));
    const deleting = elapsed(() => store.deleteTurn('turno-a'));
    // Se comparan con escribirlo para no depender del equipo. Recorrer la bitácora una vez por
    // entrada tarda más de 25 veces eso; lo normal es menos de una.
    expect(Math.max(reading, deleting)).toBeLessThan(writing * 5);
  });

  test('eliminar uno que no existe no hace nada', () => {
    const store = open();
    fillTurn(store, 'a');
    store.deleteTurn('nadie');
    expect(store.turns()).toHaveLength(1);
  });

  test('el identificador queda libre y parte sin historia', () => {
    const store = open();
    fillTurn(store, 'a');
    store.deleteTurn('a');
    store.insertTurn(turn({ id: 'a' }));
    expect(store.receipts('a')).toEqual([]);
    expect(store.appendLog('a', [logEntry()])[0]?.sequence).toBe(1);
  });
});

describe('versión del esquema', () => {
  test('un archivo nuevo queda en la versión 2', () => {
    open();
    expect(openDirectly().prepare('PRAGMA user_version').get()?.user_version).toBe(2);
  });

  test('uno de la versión 1 se abre con todo lo suyo y queda en la 2', () => {
    const old = open();
    fillTurn(old, 'a');
    const saved = contents(old, 'a');
    close(old);
    const marked = openDirectly();
    marked.exec('PRAGMA user_version = 1');
    close(marked);

    const store = open();
    expect(contents(store, 'a')).toEqual(saved);
    expect(openDirectly().prepare('PRAGMA user_version').get()?.user_version).toBe(2);
  });

  test('un archivo de otra versión se rechaza sin tocarlo', () => {
    const newer = openDirectly();
    newer.exec('CREATE TABLE future (id TEXT); PRAGMA user_version = 3;');
    close(newer);
    const before = readFileSync(path);

    expect(() => openStore(path)).toThrow('versión de esquema 3');
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  test('si no se puede crear el esquema, no queda a medias', () => {
    const foreign = openDirectly();
    foreign.exec('CREATE TABLE attempts (id TEXT)');
    close(foreign);

    expect(() => openStore(path)).toThrow('attempts');
    const database = openDirectly();
    expect(objectNames(database)).toEqual(['attempts']);
    expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(0);
  });
});
