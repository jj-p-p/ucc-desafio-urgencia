import { describe, expect, test } from 'vitest';
import { ageLabel, dateLabel, toLocalDateTime } from '../../web/src/lib/format.ts';

describe('horas', () => {
  test('la fecha del turno no se corre por la zona horaria del equipo', () => {
    expect(dateLabel('2026-12-16T00:00')).toBe('miércoles 16 de diciembre');
    expect(dateLabel('2026-12-16T23:59')).toBe('miércoles 16 de diciembre');
  });

  test('propone el inicio con la hora del equipo y dos dígitos', () => {
    expect(toLocalDateTime(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05T07:03');
  });
});

test.each([
  [0, 'menos de 1 min'],
  [59_999, 'menos de 1 min'],
  [60_000, '1 min'],
  [59 * 60_000, '59 min'],
  [60 * 60_000, '1 h'],
  [125 * 60_000, '2 h 5 min'],
])('antigüedad de %i ms: %s', (milliseconds, expected) => {
  expect(ageLabel(milliseconds)).toBe(expected);
});
