import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { parser } from '../../src/domain/parse.ts';
import { officialEvents } from '../support/fixtures.ts';

const base = { event_id: 'EV-1', paciente_id: 'PAC-1', fecha_hora: '2026-12-16T08:00' };
const arrival = { ...base, tipo: 'llegada' };
const MINUTE = Date.UTC(2026, 11, 16, 8, 0) / 60_000;

const issues = (value: unknown): readonly string[] => {
  const parsed = parser.parseEvent(value);
  return parsed.ok ? [] : parsed.issues;
};

describe('parseTime y formatTime', () => {
  test('cuentan minutos como si la hora local fuera UTC', () => {
    expect(parser.parseTime('1970-01-01T00:00')).toEqual({ ok: true, value: 0 });
    expect(parser.parseTime('1970-01-02T01:01')).toEqual({ ok: true, value: 1_501 });
    expect(parser.formatTime(MINUTE)).toBe('2026-12-16T08:00');
  });

  test('son inversas entre los años 0 y 9999', () => {
    const limit = (time: string) => Date.parse(time) / 60_000;
    const range = { min: limit('0000-01-01T00:00Z'), max: limit('9999-12-31T23:59Z') };
    fc.assert(
      fc.property(fc.integer(range), (at) => {
        expect(parser.parseTime(parser.formatTime(at))).toEqual({ ok: true, value: at });
      }),
    );
  });

  test('acepta el 29 de febrero solo en un año bisiesto', () => {
    expect(parser.parseTime('2028-02-29T10:00').ok).toBe(true);
    expect(parser.parseTime('2027-02-29T10:00').ok).toBe(false);
  });

  test.each([
    '2026-02-30T10:00',
    '2026-13-01T10:00',
    '2026-00-10T10:00',
    '2026-12-16T24:00',
    '2026-12-16T10:60',
    '2026-12-16T08:00Z',
    '2026-12-16T08:00:00',
    '2026-12-16T08:00-03:00',
    '2026-12-16T08:00\n',
    ' 2026-12-16T08:00',
    '2026-12-16 08:00',
    '2026-12-16',
    '26-12-16T08:00',
    '+002026-12-16T08:00',
    '+010000-01-01T00',
    '16 Dec 2026 08:00',
    '',
    MINUTE,
    ['2026-12-16T08:00'],
    // Llega así en un JSON válido, y convertirlo a texto lanza.
    { toString: 1, valueOf: 1 },
    null,
    undefined,
  ])('rechaza %j', (value) => {
    expect(parser.parseTime(value)).toEqual({
      ok: false,
      issues: ['debe ser una fecha y hora que exista, como 2026-12-16T11:05'],
    });
  });
});

describe('parseEvent', () => {
  test('traduce cada tipo y descarta los campos que no conoce', () => {
    const common = { id: 'EV-1', patientId: 'PAC-1', at: MINUTE };
    const cases = [
      [
        { ...arrival, nota: 'x', categoria: 3 },
        { ...common, kind: 'arrival' },
      ],
      [
        { ...base, tipo: 'triage', categoria: 2 },
        { ...common, kind: 'triage', category: 2 },
      ],
      [
        { ...base, tipo: 'inicio_atencion', box: 'BOX-4' },
        { ...common, kind: 'care_start', box: 'BOX-4' },
      ],
      [
        { ...base, tipo: 'alta' },
        { ...common, kind: 'discharge' },
      ],
      [
        { ...base, tipo: 'hospitalizacion' },
        { ...common, kind: 'hospitalization' },
      ],
    ];
    for (const [input, value] of cases) {
      expect(parser.parseEvent(input)).toEqual({ ok: true, value });
    }
  });

  test('lee las 311 líneas oficiales', () => {
    const parsed = officialEvents().map((event) => parser.parseEvent(event));
    expect(parsed).toHaveLength(311);
    expect(parsed.every(({ ok }) => ok)).toBe(true);
  });

  test.each([[null], [undefined], ['texto'], [7], [[arrival]]])('%j no es un evento', (value) => {
    expect(issues(value)).toEqual(['el evento debe ser un objeto']);
  });

  test('informa todos los problemas a la vez, con el nombre de cada campo', () => {
    expect(issues({})).toEqual([
      expect.stringMatching(/^event_id: .*de 1 a 64/),
      expect.stringMatching(/^paciente_id: .*de 1 a 64/),
      expect.stringMatching(/^tipo: .*llegada, triage, inicio_atencion, alta u hospitalizacion/),
      expect.stringMatching(/^fecha_hora: debe ser una fecha/),
    ]);
  });

  test('un solo campo malo da un solo problema', () => {
    expect(issues({ ...arrival, event_id: '' })).toHaveLength(1);
    expect(issues({ ...arrival, paciente_id: '' })).toHaveLength(1);
    expect(issues({ ...arrival, fecha_hora: 'ayer' })).toHaveLength(1);
  });

  describe('identificadores', () => {
    test.each(['a', 'EV-0001', 'x_1.b', 'A'.repeat(64)])('acepta %s', (id) => {
      expect(parser.parseEvent({ ...arrival, event_id: id, paciente_id: id })).toMatchObject({
        ok: true,
        value: { id, patientId: id },
      });
    });

    test.each([
      '',
      '.',
      '..',
      '-_',
      'A'.repeat(65),
      'EV:1',
      'EV 1',
      'EV/1',
      'Ñ1',
      'EV-1\n',
      1,
      null,
    ])('rechaza %j', (id) => {
      expect(issues({ ...arrival, event_id: id })).toHaveLength(1);
      expect(issues({ ...arrival, paciente_id: id })).toHaveLength(1);
      expect(issues({ ...base, tipo: 'inicio_atencion', box: id })).toEqual([
        expect.stringMatching(/^box: /),
      ]);
    });
  });

  test.each([1, 2, 3, 4, 5])('acepta la categoría %i', (categoria) => {
    expect(parser.parseEvent({ ...base, tipo: 'triage', categoria })).toMatchObject({
      ok: true,
      value: { category: categoria },
    });
  });

  test.each([0, 6, 2.5, -1, '3', 'C3', null, undefined, Number.NaN])(
    'rechaza la categoría %j',
    (categoria) => {
      expect(issues({ ...base, tipo: 'triage', categoria })).toEqual([
        expect.stringMatching(/^categoria: .*1 a 5/),
      ]);
    },
  );

  test.each(['Llegada', 'reingreso', 'constructor', '', null, ['llegada']])(
    'rechaza el tipo %j',
    (tipo) => {
      expect(issues({ ...base, tipo })).toEqual([expect.stringMatching(/^tipo: /)]);
    },
  );
});
