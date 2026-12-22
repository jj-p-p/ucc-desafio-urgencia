import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, test } from 'vitest';
import { readConfig } from '../../src/config.ts';

const DEFAULTS = {
  host: '127.0.0.1',
  port: 8080,
  database: 'data/urgencia.sqlite',
  simulatorDatabase: 'data/camas.sqlite',
  bedTimeScale: 1,
  trustProxy: false,
  eventsFile: 'test/fixtures/eventos.jsonl',
};

test('sin variables usa los valores por defecto', () => {
  expect(readConfig({})).toEqual(DEFAULTS);
});

test('.env.example documenta los mismos valores por defecto', () => {
  const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
  const variables = parseEnv(example);
  expect(Object.keys(variables)).toHaveLength(Object.keys(DEFAULTS).length);
  expect(readConfig(variables)).toEqual(DEFAULTS);
});

test('una variable vacía vale como no definida', () => {
  expect(readConfig({ URGENCIA_PORT: '', URGENCIA_DB: ' ', URGENCIA_TRUST_PROXY: '' })).toEqual(
    DEFAULTS,
  );
});

test('lee todas las variables', () => {
  expect(
    readConfig({
      URGENCIA_HOST: '0.0.0.0',
      URGENCIA_PORT: '9000',
      URGENCIA_DB: '/data/a.sqlite',
      URGENCIA_SIMULATOR_DB: '/data/b.sqlite',
      URGENCIA_BED_TIME_SCALE: '0.1',
      URGENCIA_TRUST_PROXY: '1',
      URGENCIA_EVENTS_FILE: 'otra.jsonl',
    }),
  ).toEqual({
    host: '0.0.0.0',
    port: 9000,
    database: '/data/a.sqlite',
    simulatorDatabase: '/data/b.sqlite',
    bedTimeScale: 0.1,
    trustProxy: true,
    eventsFile: 'otra.jsonl',
  });
});

test('el simulador queda en memoria si el diario también, salvo que se indique otra cosa', () => {
  expect(readConfig({ URGENCIA_DB: ':memory:' }).simulatorDatabase).toBe(':memory:');
  expect(
    readConfig({ URGENCIA_DB: ':memory:', URGENCIA_SIMULATOR_DB: 'b.sqlite' }).simulatorDatabase,
  ).toBe('b.sqlite');
});

test.each([
  ['URGENCIA_PORT', '0', '65535'],
  ['URGENCIA_BED_TIME_SCALE', '0.001', '10'],
  ['URGENCIA_TRUST_PROXY', '0', '1'],
])('%s admite sus extremos, %s y %s', (name, ...values) => {
  for (const value of values) expect(() => readConfig({ [name]: value })).not.toThrow();
});

test.each([
  ['URGENCIA_PORT', '-1'],
  ['URGENCIA_PORT', '65536'],
  ['URGENCIA_PORT', '80.5'],
  ['URGENCIA_PORT', 'http'],
  ['URGENCIA_BED_TIME_SCALE', '0'],
  ['URGENCIA_BED_TIME_SCALE', '-1'],
  ['URGENCIA_BED_TIME_SCALE', '10.1'],
  ['URGENCIA_BED_TIME_SCALE', 'rápido'],
  ['URGENCIA_TRUST_PROXY', '2'],
  ['URGENCIA_TRUST_PROXY', 'true'],
])('%s=%s se rechaza y nombra la variable', (name, value) => {
  expect(() => readConfig({ [name]: value })).toThrow(new RegExp(`${name} debe ser .+\\d`));
});
