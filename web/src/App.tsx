import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CreateTurnRequest } from '../../src/contract.ts';
import { AppHeader } from './components/AppHeader.tsx';
import { ConnectionNotice } from './components/ConnectionNotice.tsx';
import { Dashboard } from './components/Dashboard.tsx';
import { ErrorState } from './components/pieces.tsx';
import { StartScreen } from './components/StartScreen.tsx';
import type { Api } from './lib/api.ts';
import {
  applyPreferences,
  type KeyValueStorage,
  readTheme,
  readView,
  saveTheme,
  saveView,
} from './lib/preferences.ts';
import type { Session } from './lib/session.ts';

interface AppProps {
  api: Api;
  session: Session;
  storage: KeyValueStorage;
}

export function App({ api, session, storage }: AppProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const [theme, setTheme] = useState(() => readTheme(storage));
  const [savedView, setView] = useState(() => readView(storage));
  /** Se eligió empezar otro turno, sin haber dejado todavía el actual. */
  const [choosing, setChoosing] = useState(false);

  const board = state.fase === 'lista' ? state.board : null;
  const showStart = state.fase === 'inicio' || choosing;
  const view = showStart ? 'normal' : savedView;

  useEffect(() => {
    applyPreferences(document.documentElement, theme, view);
    saveTheme(storage, theme);
    saveView(storage, savedView);
  }, [storage, theme, view, savedView]);

  const shownStart = useRef(showStart);
  useEffect(() => {
    if (shownStart.current === showStart) return;
    shownStart.current = showStart;
    // Cambió la pantalla completa y con ella se fue lo que tenía el foco.
    const title = document.getElementById(showStart ? 'titulo-inicio' : 'cola');
    title?.focus({ preventScroll: true });
  }, [showStart]);

  async function create(request: CreateTurnRequest) {
    await session.create(request);
    setChoosing(false);
  }

  return (
    <>
      <a className="skip-link" href={board && !choosing ? '#cola' : '#inicio'}>
        {board && !choosing ? 'Ir a la cola' : 'Ir al contenido'}
      </a>
      <AppHeader
        clock={choosing ? null : (board?.reloj ?? null)}
        connected={state.fase === 'lista' && state.sinConexionDesde === null}
        theme={theme}
        view={view}
        onTheme={setTheme}
        onView={setView}
      />
      <p className="visually-hidden" aria-live="polite">
        {state.fase === 'lista' && state.anuncio}
      </p>
      {showStart && (
        <StartScreen
          expired={state.fase === 'inicio' && state.vencido}
          onCreate={create}
          onBack={board ? () => setChoosing(false) : undefined}
        />
      )}
      {!showStart && state.fase === 'cargando' && (
        <main id="inicio" className="start">
          <p role="status">Cargando el turno.</p>
        </main>
      )}
      {!showStart && state.fase === 'fallida' && (
        <main id="inicio" className="start">
          <ErrorState message={state.mensaje} onRetry={session.retry} />
          <p>Seguimos intentando abrir el turno.</p>
        </main>
      )}
      {!showStart && state.fase === 'lista' && (
        <>
          {state.sinConexionDesde !== null && (
            <ConnectionNotice since={state.sinConexionDesde} onRetry={session.retry} />
          )}
          <Dashboard
            api={api}
            board={state.board}
            view={view}
            onBoard={session.accept}
            onPointer={session.hold}
            onNewTurn={() => setChoosing(true)}
          />
        </>
      )}
    </>
  );
}
