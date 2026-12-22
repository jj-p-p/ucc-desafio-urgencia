import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, onTestFinished, test, vi } from 'vitest';
import { openSimulatorStore } from '../../src/simulator/store.ts';
import { temporaryDirectory } from './support.ts';

function memoryStore() {
  const store = openSimulatorStore(':memory:');
  onTestFinished(() => store.close());
  store.createSpace('a', 1);
  return store;
}

test('reparte los 8 boxes por turno y vuelve a empezar', () => {
  const store = memoryStore();
  const boxes = Array.from({ length: 10 }, (_, index) => {
    store.registerAttempt('a', `clave-${index}`, `PAC-${index}`);
    return store.reserve('a', `clave-${index}`);
  });
  expect(boxes).toEqual([
    ...['BOX-1', 'BOX-2', 'BOX-3', 'BOX-4', 'BOX-5', 'BOX-6', 'BOX-7', 'BOX-8'],
    ...['BOX-1', 'BOX-2'],
  ]);
});

test('reservar otra vez la misma clave devuelve el mismo box y no gasta un turno', () => {
  const store = memoryStore();
  store.registerAttempt('a', 'x', 'PAC-1');
  store.registerAttempt('a', 'y', 'PAC-2');
  expect([store.reserve('a', 'x'), store.reserve('a', 'x'), store.reserve('a', 'y')]).toEqual([
    'BOX-1',
    'BOX-1',
    'BOX-2',
  ]);
});

test('una clave conserva su box aunque después cambie lo que pasa en ellos, también al reabrir', () => {
  const path = join(temporaryDirectory(), 'camas.sqlite');
  const first = openSimulatorStore(path);
  first.createSpace('a', 1);
  first.registerAttempt('a', 'x', 'PAC-1');
  const use = { occupied: ['BOX-1'], released: [] };
  expect(first.reserve('a', 'x', use)).toBe('BOX-2');
  const nowBusy = { occupied: ['BOX-2', 'BOX-2'], released: ['x'] };
  expect(first.reserve('a', 'x', nowBusy)).toBe('BOX-2');
  first.close();

  const second = openSimulatorStore(path);
  onTestFinished(() => second.close());
  expect(second.reserve('a', 'x', nowBusy)).toBe('BOX-2');
  expect(second.assignments('a')).toEqual([{ paciente_id: 'PAC-1', clave: 'x', box: 'BOX-2' }]);
});

test('un archivo anterior, sin la columna del box, abre con las mismas asignaciones', () => {
  const path = join(temporaryDirectory(), 'camas.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE spaces (id TEXT PRIMARY KEY, seed REAL NOT NULL) STRICT;
    CREATE TABLE keys (
      space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      position INTEGER,
      PRIMARY KEY (space_id, key),
      UNIQUE (space_id, position)
    ) STRICT;
    INSERT INTO spaces VALUES ('a', 1);
    INSERT INTO keys VALUES ('a', 'x', 'PAC-1', 1, 1), ('a', 'y', 'PAC-2', 3, 8),
      ('a', 'z', 'PAC-3', 1, 9), ('a', 'w', 'PAC-4', 2, NULL);
  `);
  old.close();

  // Abrirlo dos veces: la segunda ya tiene la columna.
  openSimulatorStore(path).close();
  const store = openSimulatorStore(path);
  onTestFinished(() => store.close());
  expect(store.assignments('a').map(({ clave, box }) => [clave, box])).toEqual([
    ['x', 'BOX-1'],
    ['y', 'BOX-8'],
    ['z', 'BOX-1'],
  ]);
  expect(store.registerAttempt('a', 'w', 'PAC-4')).toBe(3);
  expect(store.reserve('a', 'w')).toBe('BOX-2');
});

test('lista en el orden en que se asignó y omite las claves sin box', () => {
  const store = memoryStore();
  for (const key of ['a1', 'b2', 'c3']) store.registerAttempt('a', key, `PAC-${key}`);
  store.reserve('a', 'c3');
  store.reserve('a', 'a1');
  expect(store.assignments('a')).toEqual([
    { paciente_id: 'PAC-c3', clave: 'c3', box: 'BOX-1' },
    { paciente_id: 'PAC-a1', clave: 'a1', box: 'BOX-2' },
  ]);
});

test('cuenta los intentos por clave y espacio, y rechaza la clave de otro paciente', () => {
  const store = memoryStore();
  store.createSpace('b', 1);
  expect(store.registerAttempt('a', 'x', 'PAC-1')).toBe(1);
  expect(store.registerAttempt('a', 'x', 'PAC-2')).toBeNull();
  expect(store.registerAttempt('a', 'x', 'PAC-1')).toBe(2);
  expect(store.registerAttempt('a', 'y', 'PAC-1')).toBe(1);
  expect(store.registerAttempt('b', 'x', 'PAC-2')).toBe(1);
});

test('crear un espacio que existe no cambia nada; eliminarlo borra solo lo suyo', () => {
  const store = memoryStore();
  store.createSpace('b', 2);
  for (const space of ['a', 'b']) {
    store.registerAttempt(space, 'x', 'PAC-1');
    store.reserve(space, 'x');
  }
  store.createSpace('a', 99);
  expect(store.seedOf('a')).toBe(1);
  expect(store.assignments('a')).toHaveLength(1);

  store.removeSpace('a');
  expect(store.seedOf('a')).toBeNull();
  expect(store.assignments('b')).toHaveLength(1);
  store.createSpace('a', 3);
  expect(store.assignments('a')).toEqual([]);
  expect(store.registerAttempt('a', 'x', 'PAC-2')).toBe(1);
});

test('crea la carpeta del archivo y conserva todo al reabrirlo', () => {
  const path = join(temporaryDirectory(), 'nueva', 'camas.sqlite');
  const first = openSimulatorStore(path);
  first.createSpace('a', 12.5);
  first.registerAttempt('a', 'x', 'PAC-1');
  first.reserve('a', 'x');
  first.registerAttempt('a', 'y', 'PAC-2');
  first.close();

  const second = openSimulatorStore(path);
  expect(second.seedOf('a')).toBe(12.5);
  expect(second.assignments('a')).toEqual([{ paciente_id: 'PAC-1', clave: 'x', box: 'BOX-1' }]);
  expect(second.registerAttempt('a', 'y', 'PAC-2')).toBe(2);
  expect(second.reserve('a', 'y')).toBe('BOX-2');
  second.close();
});

test('si el archivo no sirve, lo cierra y avisa', () => {
  const path = join(temporaryDirectory(), 'camas.sqlite');
  writeFileSync(path, 'esto no es una base de datos');
  const close = vi.spyOn(DatabaseSync.prototype, 'close');
  expect(() => openSimulatorStore(path)).toThrow('not a database');
  expect(close).toHaveBeenCalledOnce();
});
