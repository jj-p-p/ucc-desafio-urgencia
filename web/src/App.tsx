import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CreateTurnRequest } from '../../src/contract.ts';
import { Dashboard } from './components/Dashboard.tsx';
import { ErrorState } from './components/pieces.tsx';
import { TITLE_ID, usePlace } from './hooks.ts';
import type { Api } from './lib/api.ts';
import { applyPreferences, type KeyValueStorage, readTheme, saveTheme } from './lib/preferences.ts';
import type { Session } from './lib/session.ts';
import * as T from './lib/texts.ts';

const StartScreen = lazy(async () => ({
  default: (await import('./views/StartScreen.tsx')).StartScreen,
}));

interface AppProps {
  api: Api;
  session: Session;
  storage: KeyValueStorage;
  /** What this tab remembers until it is closed. */
  tab: KeyValueStorage;
}

export function App({ api, session, storage, tab }: AppProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const [theme, setTheme] = useState(() => readTheme(storage));
  /** Another turn was asked for, without leaving the current one yet. */
  const [choosing, setChoosing] = useState(false);
  const [, go] = usePlace();

  const board = state.fase === 'lista' ? state.board : null;
  const showStart = state.fase === 'inicio' || choosing;

  useLayoutEffect(() => {
    applyPreferences(document.documentElement, theme);
    saveTheme(storage, theme);
  }, [storage, theme]);

  const shownStart = useRef(showStart);
  useEffect(() => {
    if (showStart) document.title = 'Urgencia';
    if (shownStart.current === showStart) return;
    shownStart.current = showStart;
    // Cambió la pantalla completa: se fue lo que tenía el foco, y lo desplazado era de la otra.
    window.scrollTo(0, 0);
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [showStart]);

  async function create(request: CreateTurnRequest) {
    await session.create(request);
    setChoosing(false);
    go('cola');
  }

  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {state.fase === 'lista' && state.anuncio}
      </p>
      {showStart && (
        <Suspense>
          <StartScreen
            expired={state.fase === 'inicio' && state.vencido}
            arrived={choosing || (state.fase === 'inicio' && state.vencido)}
            onCreate={create}
            onBack={board ? () => setChoosing(false) : undefined}
          />
        </Suspense>
      )}
      {!showStart && state.fase === 'cargando' && (
        <main className="opening">
          <p role="status">{T.IN5}</p>
        </main>
      )}
      {!showStart && state.fase === 'fallida' && (
        <main className="opening">
          <ErrorState message={T.UI5} onRetry={session.retry} />
          <p className="muted">{state.mensaje}</p>
        </main>
      )}
      {!showStart && state.fase === 'lista' && (
        <Dashboard
          key={state.board.turno.turno_id}
          api={api}
          session={session}
          state={state}
          tab={tab}
          theme={theme}
          setTheme={setTheme}
          onLeave={() => setChoosing(true)}
        />
      )}
    </>
  );
}
