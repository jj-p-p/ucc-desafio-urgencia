export const THEMES = ['sistema', 'claro', 'oscuro'] as const;
export type Theme = (typeof THEMES)[number];

const THEME_KEY = 'urgencia.tema';
const TURN_KEY = 'urgencia.turno';
const DISMISSED_KEY = 'urgencia.descartados';

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Sin permiso para guardar, la pantalla funciona igual: solo olvida al recargar. */
export function safeStorage(open: () => KeyValueStorage): KeyValueStorage {
  const attempt = <T>(work: (storage: KeyValueStorage) => T): T | null => {
    try {
      return work(open());
    } catch {
      return null;
    }
  };
  return {
    getItem: (key) => attempt((storage) => storage.getItem(key)),
    setItem: (key, value) => void attempt((storage) => storage.setItem(key, value)),
    removeItem: (key) => void attempt((storage) => storage.removeItem(key)),
  };
}

export function readTheme(storage: KeyValueStorage): Theme {
  const saved = storage.getItem(THEME_KEY);
  return THEMES.find((theme) => theme === saved) ?? 'sistema';
}

export function saveTheme(storage: KeyValueStorage, theme: Theme): void {
  storage.setItem(THEME_KEY, theme);
}

export function nextTheme(theme: Theme): Theme {
  return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? 'sistema';
}

/** El atributo de `<html>` que esperan los tokens. */
export function applyPreferences(root: HTMLElement, theme: Theme): void {
  if (theme === 'sistema') delete root.dataset.theme;
  else root.dataset.theme = theme === 'claro' ? 'light' : 'dark';
}

/** Notices this tab already dismissed, so reloading does not bring them back. */
export function dismissals(tab: KeyValueStorage, turnId: string) {
  const key = `${DISMISSED_KEY}.${turnId}`;
  const read = () => new Set((tab.getItem(key) ?? '').split('\n').filter(Boolean));
  return {
    read,
    add(notice: string) {
      tab.setItem(key, [...read().add(notice)].join('\n'));
    },
  };
}

export interface TurnMemory {
  read(): string | null;
  write(turnId: string): void;
  clear(): void;
}

/**
 * Cada pestaña vuelve a su propio turno al recargar; una nueva parte con el último abierto en el
 * navegador. Olvidar un turno vencido no borra el que otra pestaña tenga abierto.
 */
export function turnMemory(browser: KeyValueStorage, tab: KeyValueStorage): TurnMemory {
  const read = () => tab.getItem(TURN_KEY) ?? browser.getItem(TURN_KEY);
  return {
    read,
    write(turnId) {
      tab.setItem(TURN_KEY, turnId);
      browser.setItem(TURN_KEY, turnId);
    },
    clear() {
      if (browser.getItem(TURN_KEY) === read()) browser.removeItem(TURN_KEY);
      tab.removeItem(TURN_KEY);
    },
  };
}

/** Enlace para abrir el mismo turno en otra pantalla. Va tras el `#`: no se envía al servidor. */
export function turnLink(turnId: string): string {
  return `#turno=${encodeURIComponent(turnId)}`;
}

export function turnFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('turno') || null;
}
