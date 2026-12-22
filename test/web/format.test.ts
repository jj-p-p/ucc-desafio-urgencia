import { describe, expect, test } from 'vitest';
import {
  ageLabel,
  countLabel,
  dateLabel,
  escalationParts,
  timeLabel,
  toLocalDateTime,
} from '../../web/src/lib/format.ts';

describe('horas', () => {
  test('del mismo día muestra solo la hora; de otro, también la fecha', () => {
    expect(timeLabel('2026-12-16T09:05', '2026-12-16T23:59')).toBe('09:05');
    expect(timeLabel('2026-12-15T23:40', '2026-12-16T00:10')).toBe('15-12 23:40');
  });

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

test('concuerda el número con el nombre', () => {
  expect(countLabel(0, 'evento', 'eventos')).toBe('0 eventos');
  expect(countLabel(1, 'evento', 'eventos')).toBe('1 evento');
});

describe('motivo del escalamiento', () => {
  test('separa etiqueta y explicación sin perder nada del motivo oficial', () => {
    expect(escalationParts('escalada de C4 a C3: espera 245 min > 2 x 120 min')).toEqual({
      label: 'Escalada de C4 a C3',
      detail: 'espera 245 min > 2 x 120 min',
    });
  });

  test('si el motivo tiene otra forma, lo muestra entero', () => {
    for (const reason of ['revisión manual', 'a mano, escalada de C4 a C3: por fiebre']) {
      expect(escalationParts(reason)).toEqual({ label: 'Escalada', detail: reason });
    }
    expect(escalationParts(null)).toEqual({ label: 'Escalada', detail: null });
  });
});
