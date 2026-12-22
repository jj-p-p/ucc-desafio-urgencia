import { describe, expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { healthOf } from '../../web/src/lib/health.ts';
import { spokenNews } from '../../web/src/lib/news.ts';
import { pendingOf, turnNoticesOf } from '../../web/src/lib/pending.ts';
import { noticeKeys } from '../../web/src/lib/session.ts';
import {
  bedsModel,
  FRESH_MS,
  type StripInput,
  type StripPiece,
  stripModel,
} from '../../web/src/lib/strip.ts';
import { assignment, board, boxes, queueRow, unresolvedRow } from './sample.ts';

type Capacity = Board['turno']['registros']['estado'];

const NOW = 1_000_000;
const { reloj, turno, sistema_camas } = board();
const RUNNING = { ...reloj, estado: 'en_marcha', velocidad: 'real' } as const;

const c1 = (paciente_id = 'PAC-1', part = {}) =>
  queueRow({ paciente_id, categoria_triage: 1, categoria_efectiva: 1, espera_min: 4, ...part });
const c2 = (paciente_id: string, espera_min: number) =>
  queueRow({ paciente_id, espera_min, excedido_min: Math.max(0, espera_min - 10) });
const refused = (paciente_id: string) =>
  queueRow({
    paciente_id,
    categoria_triage: 4,
    excedido_min: 0,
    asignacion: assignment({ clave: paciente_id, estado: 'requiere_revision' }),
  });

function input(part: Partial<Board> = {}, more: Partial<StripInput> = {}): StripInput {
  const shown = board({ reloj: RUNNING, ...part });
  return {
    board: shown,
    pending: pendingOf(shown),
    notices: turnNoticesOf(shown),
    health: healthOf(shown, { at: NOW, hourSince: NOW }, NOW),
    heardAt: NOW,
    now: NOW,
    seen: new Map(noticeKeys(shown).map((key) => [key, null])),
    volvio: false,
    dismissed: new Set(),
    ...more,
  };
}

const read = (pieces: readonly StripPiece[] = []) =>
  pieces.map(({ text }) => text.strong + text.rest);
const longest = (from: StripInput) => read(stripModel(from).steps[0]?.pieces);
const everything = (from: StripInput) => {
  const { steps, phone } = stripModel(from);
  return [...steps.flatMap(({ pieces }) => read(pieces)), ...phone.lines.flatMap(read)].join('|');
};
const allNew = (from: StripInput, at: number): StripInput => ({
  ...from,
  seen: new Map([...from.seen.keys()].map((key) => [key, at])),
});

describe('people', () => {
  test('says that nothing is urgent only when nobody is', () => {
    expect(longest(input())).toEqual(['Sin avisos urgentes']);
    expect(longest(input({ cola: [c2('PAC-2', 10)] }))).toEqual(['Sin avisos urgentes']);
    expect(everything(input({ cola: [c2('PAC-2', 11)] }))).not.toContain('Sin avisos urgentes');
    expect(everything(input({ cola: [refused('PAC-4')] }))).not.toContain('Sin avisos urgentes');
  });

  test('names the C1, the urgent unclear and the overdue C2 in that order, at every width', () => {
    const from = input({
      cola: [c1(), c2('PAC-2', 41), c2('PAC-3', 90)],
      por_aclarar: [unresolvedRow()],
    });
    expect(longest(from)).toEqual([
      'C1 esperando: PAC-1, 4 min',
      'Por aclarar: PAC-301, triage C2',
      'C2 de triage excedidas: 2; PAC-3, +80 min',
    ]);
    for (const { pieces } of stripModel(from).steps) {
      expect(pieces.map(({ key }) => key)).toEqual(['c1', 'aclarar', 'c2']);
    }
    expect(stripModel(from).phone.lines.map(read)).toEqual([
      ['C1: PAC-1', 'Por aclarar: 1'],
      ['C2 excedidas: 2, +80 min'],
    ]);
  });

  test('a C1 and an unclear one are in colour while they wait; a known C2 is not', () => {
    const { steps } = stripModel(
      input({ cola: [c1(), c2('PAC-2', 41)], por_aclarar: [unresolvedRow()] }),
    );
    expect(steps[0]?.pieces.map(({ tone }) => tone)).toEqual(['danger', 'danger', undefined]);
  });

  test('a C2 that just exceeded its goal is named for a minute, then goes sober', () => {
    const from = input({ cola: [c2('PAC-2', 11), c2('PAC-3', 90)] });
    const seen = new Map(from.seen).set([...from.seen.keys()][0] ?? '', NOW);
    expect(longest({ ...from, seen })).toEqual([
      'PAC-2, C2, espera más de 10 min',
      'C2 de triage excedidas: 2',
    ]);
    expect(longest({ ...from, seen, now: NOW + FRESH_MS - 1 })).toHaveLength(2);
    expect(longest({ ...from, seen, now: NOW + FRESH_MS })).toEqual([
      'C2 de triage excedidas: 2; PAC-3, +80 min',
    ]);
  });

  test('what does not fit is counted, never lost', () => {
    const from = input({
      cola: [c1(), refused('PAC-4')],
      boxes: boxes({
        'BOX-2': { paso_por_registrar: { paciente_id: 'PAC-9', hora: reloj.hora, evento: 'e' } },
      }),
    });
    const { steps, phone, hiddenTone } = stripModel(from);
    for (const { pieces, hidden } of steps) expect(pieces.length + hidden).toBe(3);
    expect(phone).toMatchObject({ hidden: 2 });
    expect(hiddenTone).toBe(false);
    expect(stripModel(allNew(from, NOW)).hiddenTone).toBe(true);
  });

  test('a jump of the clock asks what is missing, unless somebody urgent waits', () => {
    const salto = { desde: '2026-12-16T03:00', hasta: '2026-12-16T07:00' };
    const jumped = { reloj: { ...RUNNING, salto } };
    const text = 'La hora saltó de 03:00 a 07:00; las esperas también. ¿Falta registrar algo?';
    expect(longest(input(jumped))).toEqual([text]);
    const dismissed = new Set([`salto:${salto.desde}:${salto.hasta}`]);
    expect(longest(input(jumped, { dismissed }))).toEqual(['Sin avisos urgentes']);
    const urgent = stripModel(input({ ...jumped, cola: [c1()] }));
    expect(read(urgent.steps[0]?.pieces)).toEqual(['C1 esperando: PAC-1, 4 min']);
    expect(urgent.steps[0]?.hidden).toBe(1);
  });
});

describe('the board is not up to date', () => {
  const states: [string, Partial<Board>, Partial<StripInput>, RegExp][] = [
    ['silent', {}, { health: 'sin_datos', heardAt: NOW - 65_000 }, /Sin conexión/],
    ['ended', { reloj: { ...RUNNING, hora: reloj.fin } }, {}, /El turno terminó/],
    ['paused', { reloj: { ...RUNNING, estado: 'en_pausa' } }, {}, /En pausa/],
    [
      'the day ended',
      { reloj: { ...RUNNING, estado: 'en_pausa', aviso: 'fin_de_jornada' } },
      {},
      /La jornada de ejemplo terminó|Fin de la jornada/,
    ],
    ['the hour is stuck', {}, { health: 'no_avanza' }, /La hora no avanza/],
  ];

  test.each(states)('%s: says it first, and never that all is well', (_, part, more, expected) => {
    const from = input(part, more);
    expect(everything(from)).not.toContain('Sin avisos urgentes');
    for (const { pieces } of stripModel(from).steps) expect(read(pieces)[0]).toMatch(expected);
    expect(read(stripModel(from).phone.lines[0])[0]).toMatch(expected);
  });

  test.each(states)('%s: whoever is urgent is still counted', (_, part, more, expected) => {
    const from = input({ ...part, cola: [c1(), c2('PAC-2', 41)] }, more);
    const { steps, phone } = stripModel(from);
    for (const { pieces } of steps) {
      expect(read(pieces)[0]).toMatch(expected);
      expect(read(pieces).slice(1)).toEqual(['C1: 1', 'C2 excedidas: 1']);
    }
    expect(read(phone.lines[1])).toEqual(['C1: 1', 'C2 excedidas: 1']);
  });

  test('an ended turn says how many people it leaves behind', () => {
    const from = input({ reloj: { ...RUNNING, hora: reloj.fin }, cola: [c2('PAC-2', 41)] });
    expect(read(stripModel(from).phone.lines[1])).toEqual(['1 esperando o por aclarar']);
  });
});

describe('record limit', () => {
  const at = (estado: Capacity, part: Partial<Board> = {}) =>
    input({ ...part, turno: { ...turno, registros: { estado, quedan: 0 } } });

  test.each<[Capacity, string[], number]>([
    ['con_lugar', ['Sin avisos urgentes'], 0],
    ['por_llenarse', ['Sin avisos urgentes'], 1],
    ['sin_llegadas', ['Este turno ya no guarda más llegadas'], 1],
    ['lleno', ['Este turno ya no guarda nada más'], 1],
  ])('%s', (estado, expected, hidden) => {
    expect(longest(at(estado))).toEqual(expected);
    expect(stripModel(at(estado)).steps[0]?.hidden).toBe(hidden);
  });

  test.each<Capacity>(['con_lugar', 'por_llenarse', 'sin_llegadas', 'lleno'])(
    '%s: a C1 is still on the strip',
    (estado) => {
      for (const { pieces } of stripModel(at(estado, { cola: [c1()] })).steps) {
        expect(read(pieces).join()).toMatch(/C1/);
      }
    },
  );
});

describe('bed system', () => {
  const lines = (part: Partial<Board['sistema_camas']>, cola: Board['cola'] = [], more = {}) =>
    bedsModel(input({ sistema_camas: { ...sistema_camas, ...part }, cola }, more)).lines.map(
      ({ strong, rest }) => strong + rest,
    );
  const pending = queueRow({
    asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: reloj.hora }),
  });

  test('never says that it answers before it did', () => {
    expect(lines({})).toEqual(['Camas: nadie ha pedido box todavía']);
    expect(lines({}, [queueRow({ asignacion: assignment() })])).toEqual([
      'Camas: esperando la primera respuesta',
    ]);
    expect(lines({ ultimo_box_a_las: '2026-12-16T06:50' })).toEqual([
      'Último box confirmado 06:50',
    ]);
  });

  test('down: says what to do and how many it leaves without box', () => {
    expect(lines({ estado: 'caido' })).toEqual(['Camas no responde', 'Elige el box a mano']);
    expect(lines({ estado: 'caido' }, [pending])).toEqual([
      'Camas no responde',
      '1 pendiente de box: elige a mano',
    ]);
    // Whoever is pending is counted here, not twice.
    const down = input({ sistema_camas: { ...sistema_camas, estado: 'caido' }, cola: [pending] });
    expect(everything(down)).not.toContain('Pendiente de box');
  });

  test('back: says it until somebody dismisses it', () => {
    const back = { ultimo_box_a_las: reloj.hora, desde: reloj.hora };
    expect(lines(back)[0]).toBe('Camas volvió a responder a las 07:05.');
    const dismissed = new Set([`camas:${reloj.hora}`]);
    expect(lines(back, [], { dismissed })).toEqual(['Último box confirmado 07:05']);
  });
});

describe('for a screen reader', () => {
  const news = (from: Board, keys = noticeKeys(from)) => spokenNews(from, new Set(keys));

  test('says only what is new, in the order of the strip', () => {
    const shown = board({ cola: [c1(), c1('PAC-2'), refused('PAC-4')] });
    const keys = noticeKeys(shown);
    expect(news(shown, [])).toBe('');
    expect(news(shown, keys.slice(1))).toMatch(/^C1 esperando: PAC-2, 4 min\. .*PAC-4/);
    expect(news(shown, keys.slice(1))).not.toContain('PAC-1,');
  });

  test('several at once are a single announcement of four and how many more', () => {
    const shown = board({ cola: ['1', '2', '3', '4', '5', '6'].map((n) => c1(`PAC-${n}`)) });
    expect(news(shown)).toMatch(/PAC-4, 4 min\. Ver 2 avisos más\.$/);
  });

  test('several overdue C2 are told by their number', () => {
    const shown = board({ cola: [c2('PAC-2', 11), c2('PAC-3', 12)] });
    expect(news(shown)).toBe('C2 de triage excedidas: 2.');
    expect(news(board({ cola: [c2('PAC-2', 21)] }))).toBe('PAC-2, C2, espera más de 20 min.');
  });

  test('a confirmed box says that the person still has to be moved', () => {
    const shown = board({
      cola: [
        queueRow({
          excedido_min: 0,
          asignacion: assignment({ estado: 'asignado', box: 'BOX-3' }),
        }),
      ],
    });
    expect(news(shown)).toBe('Camas asignó BOX-3 a PAC-204. Falta pasar.');
  });
});

test('a wall counts what is urgent and never names it: nobody can scroll there', () => {
  const cola = [c1(), c1('PAC-2'), c2('PAC-3', 41), c2('PAC-4', 12), c2('PAC-5', 5)];
  const por_aclarar = [unresolvedRow({ categoria: 1 })];
  const { counters } = stripModel(input({ cola, por_aclarar }));
  expect(read(counters).map((piece) => piece.match(/\d+$/)?.[0])).toEqual(['2', '1', '2']);
  expect(read(counters).join()).not.toMatch(/PAC-/);
  expect(stripModel(input()).counters).toEqual([]);
});
