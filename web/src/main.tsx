import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { createApi, openStream } from './lib/api.ts';
import { safeStorage, turnFromHash, turnMemory } from './lib/preferences.ts';
import { createSession } from './lib/session.ts';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/views.css';
import './styles/screens.css';

const storage = safeStorage(() => localStorage);
const tab = safeStorage(() => sessionStorage);
const api = createApi();

function work() {
  const memory = turnMemory(storage, tab);
  // El turno llega en el enlace, se recuerda y sale de la dirección: así no queda a la vista ni en
  // el historial, y los enlaces internos de la página pueden usar el `#`. La vista se conserva.
  const linkedTurn = turnFromHash(location.hash);
  if (linkedTurn) {
    memory.write(linkedTurn);
    history.replaceState(null, '', location.pathname);
  }
  window.addEventListener('hashchange', () => {
    if (turnFromHash(location.hash)) location.reload();
  });
  const session = createSession({ api, openStream, memory });
  window.addEventListener('offline', session.lose);
  window.addEventListener('online', session.retry);
  session.start();
  return <App api={api} session={session} storage={storage} tab={tab} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Falta el elemento #root');
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>{work()}</ErrorBoundary>
  </StrictMode>,
);
