/** With the pointer still over the list for this long, whoever left it there is not acting. */
export const POINTER_MS = 10_000;
/** After touching or scrolling. */
export const TOUCH_MS = 3_000;

/**
 * Knows whether somebody is acting on a list, so it does not move under their hand. A dialog or the
 * keyboard inside a row hold it without limit; the pointer and the finger, for a while.
 */
export function createHold(notify: (held: boolean) => void) {
  let pinned = false;
  let pointerUntil = 0;
  let touchUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function update() {
    clearTimeout(timer);
    const left = Math.max(pointerUntil, touchUntil) - Date.now();
    notify(pinned || left > 0);
    if (left > 0) timer = setTimeout(update, left);
  }

  return {
    pin(on: boolean) {
      pinned = on;
      update();
    },
    pointer() {
      pointerUntil = Date.now() + POINTER_MS;
      update();
    },
    pointerOut() {
      pointerUntil = 0;
      update();
    },
    touch() {
      touchUntil = Date.now() + TOUCH_MS;
      update();
    },
    stop() {
      clearTimeout(timer);
    },
  };
}
