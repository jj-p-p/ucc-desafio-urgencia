import { expect, test } from 'vitest';
import { chooseBox } from '../../src/simulator/choose-box.ts';

const ALL = Array.from({ length: 8 }, (_, index) => `BOX-${index + 1}`);
const choose = (last: string | null, reserved: string[] = [], occupied: string[] = []) =>
  chooseBox({ last, reserved, occupied });

test('sin nada en uso sigue la rueda, y después de BOX-8 vuelve a BOX-1', () => {
  expect(choose(null)).toBe('BOX-1');
  expect(choose('BOX-3')).toBe('BOX-4');
  expect(choose('BOX-8')).toBe('BOX-1');
});

test('da el único sin personas ni reserva, esté donde esté en la rueda', () => {
  for (const free of ALL) {
    const others = ALL.filter((box) => box !== free);
    expect(choose('BOX-5', [], others)).toBe(free);
    expect(choose('BOX-5', others)).toBe(free);
  }
});

test('una reserva vigente pesa más que las personas adentro', () => {
  // BOX-1 a BOX-7 esperan a alguien; en BOX-8 hay dos personas y no espera a nadie.
  expect(choose('BOX-7', ALL.slice(0, 7), ['BOX-8', 'BOX-8'])).toBe('BOX-8');
});

test('con las mismas reservas, da el box con menos personas', () => {
  const crowded = [...ALL, ...ALL, 'BOX-1', 'BOX-2'];
  expect(choose(null, [], crowded)).toBe('BOX-3');
  expect(choose('BOX-8', ALL, crowded)).toBe('BOX-3');
});

test('box-1 es BOX-1, y un box que no es de los ocho no cuenta', () => {
  expect(choose(null, [], ['box-1', 'BOX-99', 'Pasillo'])).toBe('BOX-2');
});
