import { describe, expect, test } from 'vitest';
import {
  applyPreferences,
  dismissals,
  type KeyValueStorage,
  nextTheme,
  readTheme,
  safeStorage,
  saveTheme,
  type Theme,
  turnFromHash,
  turnLink,
  turnMemory,
} from '../../web/src/lib/preferences.ts';
import { memoryStorage } from './storage.ts';

test('recuerda tema y turno por separado', () => {
  const storage = memoryStorage();
  saveTheme(storage, 'oscuro');
  const memory = turnMemory(storage, memoryStorage());
  memory.write('abc');
  expect(readTheme(storage)).toBe('oscuro');
  expect(memory.read()).toBe('abc');
  memory.clear();
  expect(memory.read()).toBeNull();
  expect(readTheme(storage)).toBe('oscuro');
});

test('sin nada guardado, o con un valor desconocido, sigue al sistema', () => {
  const storage = memoryStorage();
  expect(readTheme(storage)).toBe('sistema');
  storage.setItem('urgencia.tema', 'fucsia');
  expect(readTheme(storage)).toBe('sistema');
});

test('con permiso para guardar, usa el almacenamiento del navegador', () => {
  const browser = memoryStorage();
  const storage = safeStorage(() => browser);
  saveTheme(storage, 'oscuro');
  expect(readTheme(browser)).toBe('oscuro');
  expect(readTheme(storage)).toBe('oscuro');
  storage.removeItem('urgencia.tema');
  expect(readTheme(browser)).toBe('sistema');
});

test('si el navegador prohíbe guardar, no falla: solo olvida', () => {
  const storage = safeStorage((): KeyValueStorage => {
    throw new DOMException('denegado', 'SecurityError');
  });
  const memory = turnMemory(storage, storage);
  expect(() => memory.write('abc')).not.toThrow();
  expect(() => memory.clear()).not.toThrow();
  expect(memory.read()).toBeNull();
});

test('el botón de tema recorre los tres y vuelve al primero', () => {
  const seen: Theme[] = ['sistema'];
  for (let click = 0; click < 3; click += 1) seen.push(nextTheme(seen.at(-1) ?? 'sistema'));
  expect(seen).toEqual(['sistema', 'claro', 'oscuro', 'sistema']);
});

test('fija en la página el atributo que esperan los tokens, y lo quita', () => {
  const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  applyPreferences(root, 'claro');
  expect(root.dataset).toEqual({ theme: 'light' });
  applyPreferences(root, 'oscuro');
  expect(root.dataset).toEqual({ theme: 'dark' });
  applyPreferences(root, 'sistema');
  expect(root.dataset).toEqual({});
});

test('a dismissed notice stays dismissed when the tab reloads, only in its turn', () => {
  const tab = memoryStorage();
  dismissals(tab, 'turno-1').add('salto:a:b');
  dismissals(tab, 'turno-1').add('conexion');
  expect([...dismissals(tab, 'turno-1').read()]).toEqual(['salto:a:b', 'conexion']);
  expect(dismissals(tab, 'turno-2').read().size).toBe(0);
});

describe('turno recordado con varias pestañas', () => {
  function twoTabs() {
    const browser = memoryStorage();
    const first = turnMemory(browser, memoryStorage());
    const second = turnMemory(browser, memoryStorage());
    first.write('turno-1');
    second.write('turno-2');
    return { browser, first, second };
  }

  test('cada una vuelve al suyo, y una nueva parte con el último abierto', () => {
    const { browser, first, second } = twoTabs();
    expect(first.read()).toBe('turno-1');
    expect(second.read()).toBe('turno-2');
    expect(turnMemory(browser, memoryStorage()).read()).toBe('turno-2');
  });

  test('si vence el de una, el de la otra sigue recordado', () => {
    const { browser, first } = twoTabs();
    first.clear();
    expect(turnMemory(browser, memoryStorage()).read()).toBe('turno-2');
  });

  test('si vence el último abierto, nadie lo recuerda', () => {
    const { browser, second } = twoTabs();
    second.clear();
    expect(second.read()).toBeNull();
    expect(turnMemory(browser, memoryStorage()).read()).toBeNull();
  });

  test('una pestaña nueva cuyo turno venció también lo olvida', () => {
    const { browser } = twoTabs();
    const fresh = turnMemory(browser, memoryStorage());
    fresh.clear();
    expect(fresh.read()).toBeNull();
  });
});

describe('enlace a un turno', () => {
  test('lo que se escribe en el enlace es lo que se lee', () => {
    expect(turnFromHash(turnLink('a+b/c=&d'))).toBe('a+b/c=&d');
  });

  test.each(['', '#cola', '#turno='])('«%s» no trae un turno', (hash) => {
    expect(turnFromHash(hash)).toBeNull();
  });
});
