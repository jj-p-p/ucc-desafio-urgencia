import { expect, test } from 'vitest';
import { eventWindow, RULES, TURN_MINUTES } from '../../src/domain/rules.ts';
import { officialTargets } from '../support/fixtures.ts';

test('los tiempos objetivo son los del archivo oficial', () => {
  const targets = Object.fromEntries(
    Object.entries(RULES.targets).map(([category, minutes]) => [`C${category}`, minutes]),
  );
  expect(targets).toEqual(officialTargets());
});

test('la ventana va desde un día antes del inicio hasta el fin del turno', () => {
  expect(TURN_MINUTES).toBe(1_440);
  expect(eventWindow(10_000)).toEqual({ from: 8_560, to: 11_440 });
});
