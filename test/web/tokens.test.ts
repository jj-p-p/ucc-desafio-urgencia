import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const css = readFileSync(new URL('../../web/src/styles/tokens.css', import.meta.url), 'utf8');

const colors = new Map<string, { claro: string; oscuro: string }>();
for (const [, name, claro, oscuro] of css.matchAll(
  /--([\w-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/g,
)) {
  if (name && claro && oscuro) colors.set(name, { claro, oscuro });
}

/** Luminancia relativa y razón de contraste según WCAG 2.2. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const surfaces = ['bg', 'surface', 'surface-raised'];
const tinted = ['danger-bg', 'warning-bg', 'success-bg', 'info-bg'];

const textPairs: Array<[string, string]> = [
  ...['text', 'text-muted'].flatMap((name) =>
    [...surfaces, ...tinted].map((on): [string, string] => [name, on]),
  ),
  ...['brand', 'action', 'danger', 'warning', 'success'].flatMap((name) =>
    surfaces.map((on): [string, string] => [name, on]),
  ),
  ['danger', 'danger-bg'],
  ['action', 'danger-bg'],
  ['warning', 'warning-bg'],
  ['success', 'success-bg'],
  ['info', 'info-bg'],
  ['header-text', 'header-bg'],
  ['on-brand', 'brand'],
  ['on-action', 'action'],
  ['on-action', 'action-hover'],
  ['on-c1', 'c1'],
  ['on-c2', 'c2'],
  ['on-c3', 'c3'],
  ['on-c4', 'c4'],
  ['on-c5', 'c5'],
];

const shapePairs: Array<[string, string]> = [
  ...['border-strong', 'focus', 'c1', 'c2', 'c3-border', 'c4', 'c5'].flatMap((name) =>
    surfaces.map((on): [string, string] => [name, on]),
  ),
  ['focus', 'danger-bg'],
  ['focus', 'warning-bg'],
  ['focus-on-header', 'header-bg'],
  ['header-border', 'header-bg'],
];

describe.each(['claro', 'oscuro'] as const)('contraste en tema %s', (theme) => {
  const ratio = (name: string, on: string) => {
    const a = colors.get(name);
    const b = colors.get(on);
    if (!a || !b) throw new Error(`Falta el token ${a ? on : name}`);
    return contrast(a[theme], b[theme]);
  };

  test.each(textPairs)('texto: %s sobre %s llega a 4,5', (name, on) => {
    expect(ratio(name, on)).toBeGreaterThanOrEqual(4.5);
  });

  test.each(shapePairs)('forma: %s sobre %s llega a 3', (name, on) => {
    expect(ratio(name, on)).toBeGreaterThanOrEqual(3);
  });
});
