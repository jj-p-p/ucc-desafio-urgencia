/** Where the page is. It lives in the query, so a view can be linked, reloaded and left with Back. */

export const WORK_VIEWS = ['cola', 'triage', 'boxes', 'historial'] as const;
export type WorkView = (typeof WORK_VIEWS)[number];
export type View = WorkView | 'personal' | 'espera';

export const HISTORY_SECTIONS = [
  'relevo',
  'avisos',
  'recibido',
  'cambios',
  'metricas',
  'corte',
] as const;
export type HistorySection = (typeof HISTORY_SECTIONS)[number];

export interface Place {
  view: View;
  section: HistorySection;
}

export const VIEW_NAME: Readonly<Record<View, string>> = {
  cola: 'Cola',
  triage: 'Triage',
  boxes: 'En atención',
  historial: 'Historial',
  personal: 'Pantalla del personal',
  espera: 'Pantalla de la sala de espera',
};

const VIEWS: readonly View[] = [...WORK_VIEWS, 'personal', 'espera'];

/** An unknown view opens the queue: a mistyped link must not leave anybody without a screen. */
export function placeFrom(search: string): Place {
  const query = new URLSearchParams(search);
  return {
    view: VIEWS.find((view) => view === query.get('vista')) ?? 'cola',
    section: HISTORY_SECTIONS.find((section) => section === query.get('seccion')) ?? 'relevo',
  };
}

export function placeLink(view: View, section: HistorySection = 'relevo'): string {
  if (view === 'cola') return '/';
  return section === 'relevo' ? `/?vista=${view}` : `/?vista=${view}&seccion=${section}`;
}

export const isWorkView = (view: View): view is WorkView =>
  WORK_VIEWS.some((candidate) => candidate === view);

/** The waiting room opens with its own code, which does not lead to the turn. */
export function callsCodeFrom(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('pantalla') || null;
}

export const callsLink = (code: string) =>
  `${placeLink('espera')}#pantalla=${encodeURIComponent(code)}`;
