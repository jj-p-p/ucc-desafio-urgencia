import { expect, test, vi } from 'vitest';
import { systemTimers } from '../../src/beds/timers.ts';

test('mide el tiempo del proceso, ejecuta una vez y no ejecuta lo cancelado', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try {
    const seen: string[] = [];
    const start = systemTimers.now();
    systemTimers.after(50, () => seen.push('a'));
    const cancel = systemTimers.after(50, () => seen.push('b'));
    cancel();
    cancel();

    vi.advanceTimersByTime(49);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(151);
    expect(seen).toEqual(['a']);
    expect(systemTimers.now() - start).toBe(200);
  } finally {
    vi.useRealTimers();
  }
});
