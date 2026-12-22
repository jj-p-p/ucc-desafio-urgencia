import { expect, test } from 'vitest';
import { chooseBox } from '../../src/simulator/choose-box.ts';

const ALL = Array.from({ length: 8 }, (_, index) => `BOX-${index + 1}`);
const given = (...boxes: string[]) => boxes.map((box, index) => ({ key: `clave-${index}`, box }));
const choose = (boxes: string[], occupied: string[] = [], released: string[] = []) =>
  chooseBox(given(...boxes), { occupied, released });

test('sin nada en uso sigue la rueda, y después de BOX-8 vuelve a BOX-1', () => {
  expect(choose([])).toBe('BOX-1');
  expect(choose(['BOX-3'], [], ['clave-0'])).toBe('BOX-4');
  expect(choose(['BOX-8'], [], ['clave-0'])).toBe('BOX-1');
});

test('da el único sin personas ni reserva, esté donde esté en la rueda', () => {
  for (const free of ALL) {
    const occupied = ALL.filter((box) => box !== free);
    expect(choose(['BOX-5'], occupied, ['clave-0'])).toBe(free);
  }
});

test('una reserva vigente pesa más que las personas en atención', () => {
  // BOX-1 a BOX-7 esperan a alguien; en BOX-8 hay dos personas y no espera a nadie.
  expect(choose(ALL.slice(0, 7), ['BOX-8', 'BOX-8'])).toBe('BOX-8');
});

test('con las mismas reservas, da el box con menos personas', () => {
  const twoEach = [...ALL, ...ALL];
  expect(choose([], [...twoEach, 'BOX-1', 'BOX-2'])).toBe('BOX-3');
  expect(choose(ALL, [...twoEach, 'BOX-1', 'BOX-2'])).toBe('BOX-3');
});

test('una reserva que ya no espera a nadie no cuenta', () => {
  expect(choose(ALL, [], ['clave-5'])).toBe('BOX-6');
});

test('box-1 es BOX-1, y un box que no es de los ocho no cuenta', () => {
  expect(choose([], ['box-1', 'BOX-99', 'Pasillo'])).toBe('BOX-2');
});
