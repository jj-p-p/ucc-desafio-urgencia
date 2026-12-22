import {
  type ComponentProps,
  type ComponentType,
  createElement,
  useSyncExternalStore,
} from 'react';

/**
 * What the first look at the queue does not need, in a file of its own. It is asked for as soon as
 * the board is shown: if the connection is lost later, everything still opens. `React.lazy` would
 * leave the view blank for an instant the first time, even with the file already here.
 */
type More = typeof import('../views/more.ts');

let loaded: More | null = null;
let loading = false;
const listeners = new Set<() => void>();

export function loadMore(): void {
  if (loaded || loading) return;
  loading = true;
  import('../views/more.ts')
    .then((module) => {
      loaded = module;
      for (const notify of listeners) notify();
    })
    .catch(() => {
      // Asked for again when something needs it, or here a moment later.
      setTimeout(loadMore, 2_000);
    })
    .finally(() => {
      loading = false;
    });
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  loadMore();
  return () => {
    listeners.delete(notify);
  };
}

/** Whether the other views are here: whoever goes to one too early sees it a moment later. */
const isLoaded = () => loaded !== null;
export const useMoreLoaded = () => useSyncExternalStore(subscribe, isLoaded, isLoaded);

const later = <Name extends keyof More>(name: Name) =>
  function Later(props: ComponentProps<More[Name]>) {
    const more = useSyncExternalStore(subscribe, () => loaded);
    return more && createElement(more[name] as ComponentType<object>, props as object);
  };

export const AnyDialog = later('AnyDialog');
export const BoxesView = later('BoxesView');
export const DemoTools = later('DemoTools');
export const HistoryView = later('HistoryView');
export const StaffScreen = later('StaffScreen');
export const TriageView = later('TriageView');
