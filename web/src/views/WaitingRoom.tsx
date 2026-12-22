import { useEffect, useState } from 'react';
import type { PublicCalls } from '../../../src/contract.ts';
import { type Api, ApiError } from '../lib/api.ts';
import * as T from '../lib/texts-views.ts';

const ASK_MS = 5_000;
const GONE_MS = 30_000;
/** An old call sends somebody to a box that may already have another person. */
const SILENT_MS = 15_000;

type RoomState =
  { estado: 'cargando' | 'sin_conexion' | 'cerrada' } | { estado: 'lista'; calls: PublicCalls };

/** Its own code and its own route: from here nobody gets to the turn. */
export function WaitingRoom({ api, code }: { api: Pick<Api, 'publicCalls'>; code: string | null }) {
  const [state, setState] = useState<RoomState>({ estado: code ? 'cargando' : 'cerrada' });

  useEffect(() => {
    if (!code) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let heard = Date.now();
    async function ask() {
      let wait = ASK_MS;
      try {
        const calls = await api.publicCalls(code ?? '');
        if (stopped) return;
        heard = Date.now();
        setState({ estado: 'lista', calls });
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiError && error.code === 'no_encontrado') {
          // It may be extended: then it answers again.
          wait = GONE_MS;
          setState({ estado: 'cerrada' });
        } else if (Date.now() - heard >= SILENT_MS) setState({ estado: 'sin_conexion' });
      }
      timer = setTimeout(ask, wait);
    }
    void ask();
    // A request may take longer than the time after which its answer is worth nothing.
    const watch = setInterval(() => {
      if (Date.now() - heard < SILENT_MS) return;
      setState((current) => (current.estado === 'cerrada' ? current : { estado: 'sin_conexion' }));
    }, 1_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(watch);
    };
  }, [api, code]);

  const ready = state.estado === 'lista' ? state.calls : null;
  const text = { cargando: '', sin_conexion: T.PS5, cerrada: T.PS7, lista: T.PS4 }[state.estado];
  return (
    <div className="far public">
      <header className="header" data-health={state.estado === 'sin_conexion' ? 'stale' : 'ok'}>
        <div className="title">
          <h1>Urgencia</h1>
          <span>{ready?.simulada ? T.SI1 : T.SI3}</span>
        </div>
      </header>
      <main aria-live="polite">
        {ready && ready.llamados.length > 0 ? (
          <ul className="calls">
            {ready.llamados.map(({ paciente_id, box, aviso }) => (
              <li key={`${paciente_id}:${aviso}`}>
                <span>{paciente_id}</span>
                <span>{box ? T.PS1(box) : T.PS2}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty">{text}</div>
        )}
      </main>
      <footer className="say">
        {T.PS3.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </footer>
    </div>
  );
}
