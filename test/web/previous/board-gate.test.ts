import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBoardGate } from '../../../web/src/previous/lib/board-gate.ts';
import { board } from '../sample.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const shown: number[] = [];
  const gate = createBoardGate((item) => shown.push(item.version));
  return { shown, gate, receive: (version: number) => gate.receive(board({ version })) };
}

test('con el puntero quieto muestra cada tablero de inmediato', () => {
  const { shown, receive } = setup();
  receive(1);
  receive(2);
  expect(shown).toEqual([1, 2]);
});

test('mientras el puntero se mueve no cambia nada, y al parar muestra solo lo último', () => {
  const { shown, gate, receive } = setup();
  gate.hold();
  receive(1);
  vi.advanceTimersByTime(1_000);
  gate.hold();
  receive(2);
  vi.advanceTimersByTime(1_499);
  expect(shown).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(shown).toEqual([2]);
  receive(3);
  expect(shown).toEqual([2, 3]);
});

test('aunque el puntero no pare, nada espera más de cinco segundos', () => {
  const { shown, gate, receive } = setup();
  gate.hold();
  receive(1);
  for (let elapsed = 0; elapsed < 5_000; elapsed += 500) {
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(500);
    if (elapsed < 4_500) gate.hold();
  }
  expect(shown).toEqual([1]);
});

test('al cambiar de turno olvida lo retenido y deja de retener', () => {
  const { shown, gate, receive } = setup();
  gate.hold();
  receive(1);
  gate.reset();
  receive(2);
  expect(shown).toEqual([2]);
  vi.advanceTimersByTime(10_000);
  expect(shown).toEqual([2]);
});
