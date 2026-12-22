import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createRefresher } from '../../web/src/lib/refresher.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(load: () => Promise<number>) {
  const data: number[] = [];
  const errors: unknown[] = [];
  const refresher = createRefresher(
    load,
    (item) => data.push(item),
    (error) => errors.push(error),
  );
  return { refresher, data, errors };
}

test('muchos cambios seguidos dan una solicitud ahora y otra al final', async () => {
  let calls = 0;
  const { refresher, data } = setup(async () => ++calls);
  for (let change = 0; change < 20; change += 1) refresher.request();
  await vi.advanceTimersByTimeAsync(999);
  expect(data).toEqual([1]);
  await vi.advanceTimersByTimeAsync(1);
  expect(data).toEqual([1, 2]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(data).toEqual([1, 2]);
});

test('no lanza una segunda solicitud mientras la primera sigue en curso', async () => {
  let calls = 0;
  const { refresher } = setup(() => {
    calls += 1;
    return new Promise(() => {});
  });
  refresher.request();
  refresher.request();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(calls).toBe(1);
});

test('tras una falla avisa y se puede volver a pedir', async () => {
  let calls = 0;
  const { refresher, data, errors } = setup(async () => {
    calls += 1;
    if (calls === 1) throw new Error('caído');
    return calls;
  });
  refresher.request();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(errors).toHaveLength(1);
  refresher.request();
  await vi.advanceTimersByTimeAsync(0);
  expect(data).toEqual([2]);
});

test('al cerrarse no entrega respuestas tardías ni pide de nuevo', async () => {
  let calls = 0;
  const { refresher, data } = setup(async () => ++calls);
  refresher.request();
  refresher.request();
  refresher.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(data).toEqual([]);
  expect(calls).toBe(1);
});

test('cerrado durante la pausa, tampoco queda nada programado', async () => {
  let calls = 0;
  const { refresher } = setup(async () => ++calls);
  refresher.request();
  refresher.request();
  await vi.advanceTimersByTimeAsync(500);
  refresher.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(calls).toBe(1);
});

test('cerrado, una falla tardía no se muestra', async () => {
  const { refresher, errors } = setup(() => Promise.reject(new Error('caído')));
  refresher.request();
  refresher.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(errors).toEqual([]);
});
