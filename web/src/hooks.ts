import { useCallback, useEffect, useRef, useState } from 'react';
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
