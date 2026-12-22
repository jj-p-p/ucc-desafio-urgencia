import { expect, test } from 'vitest';
import { drawAttempt } from '../../src/simulator/draws.ts';

const DRAWS = Array.from({ length: 20_000 }, (_, index) =>
  drawAttempt(index % 40, `clave-${Math.floor(index / 40)}`, (index % 3) + 1),
);

function share(matches: (draw: (typeof DRAWS)[number]) => boolean): number {
  return DRAWS.filter(matches).length / DRAWS.length;
}

test('la misma semilla, clave e intento dan siempre la misma suerte', () => {
  expect(drawAttempt(1, 'a', 1)).toEqual(drawAttempt(1, 'a', 1));
});

test('cambiar la semilla, la clave o el intento cambia la suerte', () => {
  const latencies = [
    drawAttempt(1, 'a', 1),
    drawAttempt(2, 'a', 1),
    drawAttempt(1, 'b', 1),
    drawAttempt(1, 'a', 2),
    // Sin separar los datos, estos dos serían la misma entrada.
    drawAttempt(1, '1', 1),
    drawAttempt(11, '', 1),
  ].map((draw) => draw.latencyMs);
  expect(new Set(latencies).size).toBe(latencies.length);
});

test('falla 1 de cada 5 veces', () => {
  expect(share((draw) => draw.fails)).toBeCloseTo(0.2, 1.7);
});

test('demora entre 0 y 6 segundos, repartidos por igual', () => {
  expect(share((draw) => draw.latencyMs >= 0 && draw.latencyMs < 6_000)).toBe(1);
  for (const second of [1, 2, 3, 4, 5]) {
    expect(share((draw) => draw.latencyMs < second * 1_000)).toBeCloseTo(second / 6, 1.7);
  }
});

test('con el sistema sano, 4 de cada 10 intentos sirven dentro de 3 segundos', () => {
  expect(share((draw) => !draw.fails && draw.latencyMs < 3_000)).toBeCloseTo(0.4, 1.7);
});
