import { expect, test } from 'vitest';
import { FakeTimers } from './fake-timers.ts';

test('ejecuta por hora de vencimiento y respeta el orden de creación en los empates', async () => {
  const timers = new FakeTimers();
  const seen: string[] = [];
  timers.after(20, () => seen.push('b'));
  timers.after(10, () => seen.push('a'));
  timers.after(20, () => seen.push('c'));

  await timers.advance(19);
  expect(seen).toEqual(['a']);
  await timers.advance(1);
  expect(seen).toEqual(['a', 'b', 'c']);
  expect(timers.now()).toBe(20);
});

test('incluye lo que se programa después de una promesa durante el avance', async () => {
  const timers = new FakeTimers();
  const wait = (ms: number) => new Promise<void>((resolve) => timers.after(ms, resolve));
  const seen: number[] = [];
  void (async () => {
    await wait(10);
    seen.push(timers.now());
    await wait(10);
    seen.push(timers.now());
  })();

  await timers.advance(25);
  expect(seen).toEqual([10, 20]);
});

test('lo cancelado no se ejecuta', async () => {
  const timers = new FakeTimers();
  let ran = false;
  const cancel = timers.after(5, () => {
    ran = true;
  });
  cancel();
  cancel();

  await timers.advance(10);
  expect(ran).toBe(false);
  expect(timers.pending).toBe(0);
});
