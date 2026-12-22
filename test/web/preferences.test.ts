import { describe, expect, test } from 'vitest';
import {
  applyPreferences,
  type KeyValueStorage,
  nextTheme,
  readTheme,
  readView,
  safeStorage,
  saveTheme,
  saveView,
  type Theme,
  turnFromHash,
  turnLink,
  turnMemory,
} from '../../web/src/lib/preferences.ts';
import { memoryStorage } from './storage.ts';

test('recuerda tema, vista y turno por separado', () => {
  const storage = memoryStorage();
  saveTheme(storage, 'oscuro');
  saveView(storage, 'sala');
  turnMemory(storage).write('abc');
  expect(readTheme(storage)).toBe('oscuro');
  expect(readView(storage)).toBe('sala');
  expect(turnMemory(storage).read()).toBe('abc');
  turnMemory(storage).clear();
  expect(turnMemory(storage).read()).toBeNull();
  expect(readTheme(storage)).toBe('oscuro');
});

test('sin nada guardado, o con un valor desconocido, sigue al sistema', () => {
  const storage = memoryStorage();
  expect(readTheme(storage)).toBe('sistema');
  expect(readView(storage)).toBe('normal');
  storage.setItem('urgencia.tema', 'fucsia');
  expect(readTheme(storage)).toBe('sistema');
});

test('con permiso para guardar, usa el almacenamiento del navegador', () => {
  const browser = memoryStorage();
  const memory = turnMemory(safeStorage(() => browser));
  memory.write('abc');
  expect(turnMemory(browser).read()).toBe('abc');
  expect(memory.read()).toBe('abc');
  memory.clear();
  expect(turnMemory(browser).read()).toBeNull();
});

test('si el navegador prohíbe guardar, no falla: solo olvida', () => {
  const storage = safeStorage((): KeyValueStorage => {
    throw new DOMException('denegado', 'SecurityError');
  });
  expect(() => turnMemory(storage).write('abc')).not.toThrow();
  expect(() => turnMemory(storage).clear()).not.toThrow();
  expect(turnMemory(storage).read()).toBeNull();
});

test('el botón de tema recorre los tres y vuelve al primero', () => {
  const seen: Theme[] = ['sistema'];
  for (let click = 0; click < 3; click += 1) seen.push(nextTheme(seen.at(-1) ?? 'sistema'));
  expect(seen).toEqual(['sistema', 'claro', 'oscuro', 'sistema']);
});

test('fija en la página los atributos que esperan los tokens, y los quita', () => {
  const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  applyPreferences(root, 'claro', 'sala');
  expect(root.dataset).toEqual({ theme: 'light', view: 'room' });
  applyPreferences(root, 'oscuro', 'normal');
  expect(root.dataset).toEqual({ theme: 'dark' });
  applyPreferences(root, 'sistema', 'normal');
  expect(root.dataset).toEqual({});
});

describe('enlace a un turno', () => {
  test('lo que se escribe en el enlace es lo que se lee', () => {
    expect(turnFromHash(turnLink('a+b/c=&d'))).toBe('a+b/c=&d');
  });

  test.each(['', '#cola', '#turno='])('«%s» no trae un turno', (hash) => {
    expect(turnFromHash(hash)).toBeNull();
  });
});
