const REST_MS = 1_000;

/**
 * Vuelve a pedir un detalle cada vez que cambia el tablero, sin acumular solicitudes: una a la vez,
 * con una pausa entre ellas, y al final siempre queda lo último.
 */
export function createRefresher<T>(
  load: () => Promise<T>,
  onData: (data: T) => void,
  onError: (error: unknown) => void,
  restMs = REST_MS,
) {
  let busy = false;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run() {
    busy = true;
    again = false;
    try {
      const data = await load();
      if (!stopped) onData(data);
    } catch (error) {
      if (!stopped) onError(error);
    }
    if (stopped) return;
    timer = setTimeout(() => {
      busy = false;
      if (again) void run();
    }, restMs);
  }

  return {
    request() {
      if (busy) again = true;
      else void run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
