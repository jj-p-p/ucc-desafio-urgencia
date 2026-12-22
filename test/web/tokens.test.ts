import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const styles = new URL('../../web/src/styles/', import.meta.url);
const css = readFileSync(new URL('tokens.css', styles), 'utf8');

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
const tinted = ['danger-bg', 'warning-bg', 'success-bg'];
const cross = (names: string[], grounds: string[]) =>
  names.flatMap((name) => grounds.map((on): [string, string] => [name, on]));

const textPairs: Array<[string, string]> = [
  ...cross(['text', 'text-muted'], [...surfaces, ...tinted]),
  ...cross(['brand', 'link', 'danger', 'warning', 'success'], surfaces),
  ['danger', 'danger-bg'],
  ['link', 'danger-bg'],
  ['link', 'warning-bg'],
  ['warning', 'warning-bg'],
  ['success', 'success-bg'],
  ['surface', 'link'],
  ['surface', 'brand'],
  ['header-bg', 'header-text'],
  ['header-text', 'header-active'],
  ['header-muted', 'header-bg'],
  ['header-muted', 'header-active'],
  ['on-action', 'action'],
  ['on-action', 'action-hover'],
  ['on-c1', 'c1'],
  ['on-c2', 'c2'],
  ['on-c3', 'c3'],
  ['on-c4', 'c4'],
  ['on-c5', 'c5'],
];

const shapePairs: Array<[string, string]> = [
  ...cross(
    ['border-strong', 'focus', 'action', 'c1', 'c2', 'c3-border', 'c4-border', 'c5-border'],
    surfaces,
  ),
  ['c1', 'danger-bg'],
  ['border-strong', 'danger-bg'],
  ['border-strong', 'warning-bg'],
  ['focus', 'danger-bg'],
  ['focus', 'warning-bg'],
  ['focus-on-header', 'header-bg'],
  ['focus-on-header', 'header-active'],
  ['header-border', 'header-bg'],
  ['header-border', 'header-active'],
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

test('las hojas de estilo solo usan nombres definidos, sin colores literales', () => {
  const sheets = readdirSync(styles).filter((file) => file.endsWith('.css'));
  const read = (file: string) => readFileSync(new URL(file, styles), 'utf8');
  const defined = new Set(
    sheets.flatMap((file) => [...read(file).matchAll(/(--[\w-]+):/g)].map(([, name]) => name)),
  );
  const used = sheets.flatMap((file) =>
    [...read(file).matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name),
  );
  expect(used.filter((name) => !defined.has(name))).toEqual([]);
  const literal = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
  expect(sheets.filter((file) => file !== 'tokens.css' && literal.test(read(file)))).toEqual([]);
});

test('la letra es el archivo revisado, con su licencia al lado', () => {
  const digest = (file: string) =>
    createHash('sha256')
      .update(readFileSync(new URL(`fonts/${file}`, styles)))
      .digest('hex');
  expect(digest('montserrat-latin-wght-normal.woff2')).toBe(
    '06b16db7a969135d48d38c49183be7fb88d4452e2a3011957c7851941f4e4879',
  );
  expect(readFileSync(new URL('fonts/OFL.txt', styles), 'utf8')).toContain(
    'SIL OPEN FONT LICENSE Version 1.1',
  );
});
