import {
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Board } from '../../src/contract.ts';
import { errorText } from './lib/api.ts';
import { type Health, type Heard, healthOf } from './lib/health.ts';
import { heldBoard } from './lib/held.ts';
import { createHold } from './lib/hold.ts';
import { createRefresher } from './lib/refresher.ts';
import { type HistorySection, type Place, placeFrom, placeLink, type View } from './lib/view.ts';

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
export function useDetail<T>(load: () => Promise<T>, version: string, restMs?: number) {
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
      restMs,
    );
    return () => refresher.current?.stop();
  }, [load, restMs]);

  // `version` no se usa dentro: es la señal para volver a pedir.
  useEffect(() => refresher.current?.request(), [load, version]);

  return { data, error, retry: () => refresher.current?.request() };
}

/** The time of this computer, every so often. */
export function useNow(everyMs = 1_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const NARROW = '(max-width: 79.99em)';

/** Whether the narrow composition is on: some lists change their order, not only their looks. */
export function useNarrow(): boolean {
  const subscribe = useCallback((notify: () => void) => {
    const query = matchMedia(NARROW);
    query.addEventListener('change', notify);
    return () => query.removeEventListener('change', notify);
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(NARROW).matches,
    () => false,
  );
}

/** Where the page is, following Back and Forward. */
export function usePlace(): [Place, (view: View, section?: HistorySection) => void] {
  const [place, setPlace] = useState(() => placeFrom(location.search));
  useEffect(() => {
    const follow = () => setPlace(placeFrom(location.search));
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);
  const go = useCallback((view: View, section?: HistorySection) => {
    const link = placeLink(view, section);
    if (link !== location.pathname + location.search) history.pushState(null, '', link);
    setPlace(placeFrom(location.search));
  }, []);
  return [place, go];
}

export type ListProps = ReturnType<typeof useHeldBoard>['listProps'];

/**
 * The lists stand still while somebody acts on them: a row that moves under the hand is a box for
 * somebody else. Everything else keeps following the turn.
 */
export function useHeldBoard(latest: Board, busy: boolean) {
  const [held, setHeld] = useState(false);
  const [shown, setShown] = useState(latest);
  const hold = useMemo(() => createHold(setHeld), []);
  useEffect(() => () => hold.stop(), [hold]);

  const sameTurn = shown.turno.turno_id === latest.turno.turno_id;
  const still = (held || busy) && sameTurn;
  if (!still && shown !== latest) setShown(latest);

  const list = useMemo(
    () => (still && shown !== latest ? heldBoard(shown, latest) : latest),
    [still, shown, latest],
  );
  /** For the element that holds a list. */
  const listProps = useMemo(
    () => ({
      onPointerMove(event: { pointerType: string }) {
        if (event.pointerType === 'touch') hold.touch();
        else hold.pointer();
      },
      onPointerDown(event: { pointerType: string }) {
        if (event.pointerType === 'touch') hold.touch();
        else hold.pointer();
      },
      onPointerLeave: () => hold.pointerOut(),
      onWheel: () => hold.touch(),
      onTouchMove: () => hold.touch(),
      onFocus({ target }: FocusEvent) {
        hold.pin(target.matches(':focus-visible') && target.closest('[data-row]') !== null);
      },
      onBlur: () => hold.pin(false),
    }),
    [hold],
  );
  return { list, still, shown: still ? shown : latest, listProps, show: setShown };
}

const ROWS = '[data-row]';
const STOPS = '[data-stop]';

/**
 * A list is a single stop of the Tab key. Up and down go from row to row, left and right between
 * the actions of a row. Without rows known yet, the first one is the way in.
 */
export function useRovingRows(list: RefObject<HTMLElement | null>) {
  const [current, setCurrent] = useState<{ row: string; stop: number } | null>(null);

  // Rows come and go: whichever remains reachable must be exactly one.
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>(ROWS)];
    const chosen = rows.find((row) => row.dataset.row === current?.row) ?? rows[0];
    for (const row of rows) {
      const stops = [...row.querySelectorAll<HTMLElement>(STOPS)];
      const reachable =
        stops[Math.min(row === chosen ? (current?.stop ?? 0) : 0, stops.length - 1)];
      for (const stop of stops) stop.tabIndex = row === chosen && stop === reachable ? 0 : -1;
    }
  });

  return {
    onKeyDown(event: KeyboardEvent) {
      const root = list.current;
      const stop = (event.target as HTMLElement).closest<HTMLElement>(STOPS);
      const row = stop?.closest<HTMLElement>(ROWS);
      if (!root || !stop || !row) return;
      const rows = [...root.querySelectorAll<HTMLElement>(ROWS)];
      const stops = [...row.querySelectorAll<HTMLElement>(STOPS)];
      const place = rows.indexOf(row);
      const column = stops.indexOf(stop);
      const moves: Readonly<Record<string, HTMLElement | undefined>> = {
        ArrowDown: rows[place + 1],
        ArrowUp: rows[place - 1],
        Home: rows[0],
        End: rows.at(-1),
      };
      const target = moves[event.key];
      let next: HTMLElement | undefined;
      if (target) {
        const others = [...target.querySelectorAll<HTMLElement>(STOPS)];
        next = others[Math.min(column, others.length - 1)];
      }
      if (event.key === 'ArrowRight') next = stops[column + 1];
      if (event.key === 'ArrowLeft') next = stops[column - 1];
      if (!next) return;
      event.preventDefault();
      next.focus();
    },
    onFocusRow(event: FocusEvent) {
      const stop = (event.target as HTMLElement).closest<HTMLElement>(STOPS);
      const row = stop?.closest<HTMLElement>(ROWS);
      if (!stop || !row) return;
      const column = [...row.querySelectorAll(STOPS)].indexOf(stop);
      setCurrent({ row: row.dataset.row ?? '', stop: column });
    },
  };
}

// ---------------------------------------------------------------- Focus

export const TITLE_ID = 'titulo';

export interface FocusPlace {
  element: Element;
  list: Element | null;
  /** Place of its row in the list, or -1 out of one. */
  row: number;
  card: Element | null;
}

export function focusPlace(element: Element): FocusPlace {
  const list = element.closest('[data-rows]');
  const rows = [...(list?.querySelectorAll(ROWS) ?? [])];
  return {
    element,
    list,
    row: rows.findIndex((row) => row.contains(element)),
    card: element.closest('[data-card]'),
  };
}

const visible = (element: Element | null | undefined): element is HTMLElement =>
  element instanceof HTMLElement && element.isConnected && element.getClientRects().length > 0;

/**
 * Leaves the focus near where it was: on the same control if nothing changed; if not, on the code
 * of the row that took that place. Never on a button of somebody else: an Enter on its way would
 * act on them.
 */
export function restoreFocus(place: FocusPlace | null, done: boolean): void {
  if (place && !done && visible(place.element)) {
    place.element.focus({ preventScroll: true });
    return;
  }
  const rows = place?.list?.isConnected ? place.list.querySelectorAll(ROWS) : [];
  const row = place && place.row >= 0 ? rows[Math.min(place.row, rows.length - 1)] : undefined;
  const card = place?.card?.isConnected ? place.card : null;
  const candidates = [
    row?.querySelector('[data-code]'),
    card?.querySelector('[data-code]'),
    document.getElementById(TITLE_ID),
  ];
  candidates.find(visible)?.focus({ preventScroll: true });
}

/**
 * When a new board removes what had the focus, it stays near. React says nothing about the focus
 * lost by what it removes itself, so the place is remembered.
 */
export function useKeptFocus(board: Board, done: readonly unknown[] = []) {
  const place = useRef<FocusPlace | null>(null);

  useEffect(() => {
    void board;
    void done;
    const last = place.current;
    if (!last) return;
    if (visible(last.element)) {
      place.current = focusPlace(last.element);
      return;
    }
    place.current = null;
    if (document.activeElement === document.body) restoreFocus(last, true);
  }, [board, done]);

  return {
    place,
    onFocus({ target }: FocusEvent) {
      place.current = focusPlace(target);
    },
    onBlur() {
      place.current = null;
    },
  };
}

const positions = new Map<string, number>();

/** Each list goes back to where it was when its view opens again. */
export function useKeptScroll(list: RefObject<HTMLElement | null>, name: string) {
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    element.scrollTop = positions.get(name) ?? 0;
    return () => void positions.set(name, element.scrollTop);
  }, [list, name]);
}

/** Changes only when the state does, not every second. */
export function useHealth(board: Board, heard: Heard): Health {
  const [, tick] = useState<Health>('al_dia');
  const health = healthOf(board, heard, Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(healthOf(board, heard, Date.now())), 1_000);
    return () => clearInterval(timer);
  }, [board, heard]);
  return health;
}
