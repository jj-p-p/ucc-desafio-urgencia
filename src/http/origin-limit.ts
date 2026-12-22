export type OriginLimit = ReturnType<typeof createOriginLimit>;

/** Cuenta por origen en ventanas que empiezan con la primera solicitud de cada uno. */
export function createOriginLimit(max: number, windowMs: number, now: () => number) {
  // Todas duran lo mismo y se agregan al final: vencen en el orden del mapa.
  const windows = new Map<string, { readonly endsAt: number; used: number }>();

  function current(origin: string) {
    for (const [key, window] of windows) {
      if (window.endsAt > now()) break;
      windows.delete(key);
    }
    return windows.get(origin);
  }

  return {
    /** Segundos que faltan para admitir otra, o 0 si cabe ahora. */
    secondsToWait(origin: string): number {
      const window = current(origin);
      return window && window.used >= max ? Math.ceil((window.endsAt - now()) / 1_000) : 0;
    },
    count(origin: string): void {
      const window = current(origin);
      if (window) window.used += 1;
      else windows.set(origin, { endsAt: now() + windowMs, used: 1 });
    },
  };
}
