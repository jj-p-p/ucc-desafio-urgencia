/** Where the page is: `/boxes`, `/historial/avisos`. It can be linked, reloaded and left with Back. */

export const WORK_VIEWS = ['cola', 'triage', 'boxes', 'historial'] as const;
export type WorkView = (typeof WORK_VIEWS)[number];
export type View = WorkView | 'personal';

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
};

const VIEWS: readonly View[] = [...WORK_VIEWS, 'personal'];

/** An unknown view opens the queue: a mistyped link must not leave anybody without a screen. */
export function placeFrom(pathname: string): Place {
  const [, first, second] = pathname.split('/');
  return {
    view: VIEWS.find((view) => view === first) ?? 'cola',
    section: HISTORY_SECTIONS.find((section) => section === second) ?? 'relevo',
  };
}

export function placeLink(view: View, section: HistorySection = 'relevo'): string {
  return view === 'historial' && section !== 'relevo' ? `/${view}/${section}` : `/${view}`;
}

export const isWorkView = (view: View): view is WorkView =>
  WORK_VIEWS.some((candidate) => candidate === view);
