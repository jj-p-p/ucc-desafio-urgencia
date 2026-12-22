import { type FocusEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '../../src/contract.ts';
import { errorText } from './lib/api.ts';
import { createRefresher } from './lib/refresher.ts';

/** Una orden al servicio: evita el doble envío y guarda el mensaje si falla. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (failure) {
      setError(errorText(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

/** Detalle que se vuelve a pedir cuando cambia `version`. `load` debe ser estable. */
export function useDetail<T>(load: () => Promise<T>, version: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresher = useRef<ReturnType<typeof createRefresher<T>> | null>(null);

  useEffect(() => {
    refresher.current = createRefresher(
      load,
      (next) => {
        setData(next);
        setError(null);
      },
      (failure) => setError(errorText(failure)),
    );
    return () => refresher.current?.stop();
  }, [load]);

  // `version` no se usa dentro: es la señal para volver a pedir.
  useEffect(() => refresher.current?.request(), [load, version]);

  return { data, error, retry: () => refresher.current?.request() };
}

interface FocusPlace {
  element: Element;
  section: Element | null;
  /** Lugar de la fila en la cola, o -1 si el foco está fuera de ella. */
  row: number;
}

const queueRows = () => document.querySelectorAll<HTMLElement>('.queue tbody tr');

/**
 * Cuando un tablero nuevo quita el elemento con foco, lo deja cerca: en la fila que ocupó ese lugar
 * o en el título de la sección. Nunca en un botón, para que un Enter ya en camino no actúe sobre
 * otra persona. React no avisa la pérdida de foco de lo que él mismo quita, así que `place` sigue.
 */
export function useKeptFocus(board: Board) {
  const place = useRef<FocusPlace | null>(null);

  // `board` no se usa dentro: solo un tablero nuevo puede quitar filas.
  useEffect(() => {
    const last = place.current;
    if (!last) return;
    const rows = queueRows();
    if (last.element.isConnected) {
      last.row = [...rows].findIndex((row) => row.contains(last.element));
      return;
    }
    place.current = null;
    if (document.activeElement !== document.body) return;
    const target =
      (last.row >= 0 && rows[Math.min(last.row, rows.length - 1)]) ||
      (last.section?.isConnected && last.section.querySelector<HTMLElement>('h2[tabindex]')) ||
      document.getElementById('cola');
    target?.focus({ preventScroll: true });
  }, [board]);

  return {
    onFocus({ target }: FocusEvent) {
      const row = [...queueRows()].findIndex((item) => item.contains(target));
      place.current = { element: target, section: target.closest('section'), row };
    },
    onBlur() {
      place.current = null;
    },
  };
}
