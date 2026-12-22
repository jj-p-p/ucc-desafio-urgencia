import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApi, openStream } from './lib/api.ts';
import { App } from './previous/App.tsx';
import { safeStorage, turnFromHash, turnMemory } from './previous/lib/preferences.ts';
import { createSession } from './previous/lib/session.ts';
import './styles/fonts.css';
import './styles/tokens.css';
import './previous/styles/base.css';
import './previous/styles/board.css';

const storage = safeStorage(() => localStorage);
const memory = turnMemory(
  storage,
  safeStorage(() => sessionStorage),
);

// El turno llega en el enlace, se recuerda y sale de la dirección: así no queda a la vista ni en
// el historial, y los enlaces internos de la página pueden usar el `#`.
const linkedTurn = turnFromHash(location.hash);
if (linkedTurn) {
  memory.write(linkedTurn);
  history.replaceState(null, '', location.pathname);
}
window.addEventListener('hashchange', () => {
  if (turnFromHash(location.hash)) location.reload();
});

const api = createApi();
const session = createSession({ api, openStream, memory });
window.addEventListener('offline', session.lose);
window.addEventListener('online', session.retry);
session.start();

const root = document.getElementById('root');
if (!root) throw new Error('Falta el elemento #root');
createRoot(root).render(
  <StrictMode>
    <App api={api} session={session} storage={storage} />
  </StrictMode>,
);
