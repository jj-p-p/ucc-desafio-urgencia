import { describe, expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { healthOf } from '../../web/src/lib/health.ts';
import { spokenNews } from '../../web/src/lib/news.ts';
import { pendingOf } from '../../web/src/lib/pending.ts';
import { noticeKeys } from '../../web/src/lib/session.ts';
import {
  bedsLine,
  counters,
  FRESH_MS,
  peoplePieces,
  type StripInput,
  type StripPiece,
  urgentPieces,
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
    health: healthOf(shown, { at: NOW, hourSince: NOW }, NOW),
    heardAt: NOW,
    now: NOW,
    seen: new Map(noticeKeys(shown).map((key) => [key, null])),
    ...more,
  };
}

const read = (pieces: readonly StripPiece[] = []) => pieces.map(({ text }) => text);
const people = (from: StripInput) => read(peoplePieces(from));
const urgent = (from: StripInput) => read(urgentPieces(from));

describe('people', () => {
  test('says that nothing is urgent only when nobody is', () => {
    expect(people(input())).toEqual(['Sin avisos urgentes']);
    expect(people(input({ cola: [c2('PAC-2', 10)] }))).toEqual(['Sin avisos urgentes']);
    expect(people(input({ cola: [c2('PAC-2', 11)] }))).toEqual(['C2 atrasadas: 1']);
  });

  test('names the C1, the urgent unclear and the overdue C2 in that order', () => {
    const from = input({
      cola: [c1(), c1('PAC-7'), c2('PAC-2', 41), c2('PAC-3', 90)],
      por_aclarar: [unresolvedRow()],
    });
    expect(people(from)).toEqual(['C1: PAC-1 +1', 'Por aclarar: 1', 'C2 atrasadas: 2']);
    // In the header too, and also on a screen that opened after they were late.
    expect(urgent(from)).toEqual(people(from));
    expect(urgentPieces(from)[0]).toMatchObject({ patient: 'PAC-1', tone: 'danger' });
  });

  test('a C2 that just exceeded its goal is named for a minute', () => {
    const from = input({ cola: [c2('PAC-2', 11), c2('PAC-3', 90)] });
    const seen = new Map(from.seen).set('c2:x', null);
    const key = [...seen.keys()].find((name) => name.includes('PAC-2')) ?? '';
    expect(key).not.toBe('');
    seen.set(key, NOW);
    const both = ['PAC-2, C2, superó 10 min', 'C2 atrasadas: 2'];
    expect(urgent({ ...from, seen })).toEqual(both);
    expect(urgent({ ...from, seen, now: NOW + FRESH_MS - 1 })).toEqual(both);
    expect(urgent({ ...from, seen, now: NOW + FRESH_MS })).toEqual(['C2 atrasadas: 2']);
    // Alone, the name says it all.
    const alone = input({ cola: [c2('PAC-2', 11)] });
    expect(urgent({ ...alone, seen })).toEqual(['PAC-2, C2, superó 10 min']);
  });

  test('without anybody urgent, a step nobody registered is said', () => {
    const paso_por_registrar = { paciente_id: 'PAC-9', hora: reloj.hora, evento: 'e' };
    const owed = { boxes: boxes({ 'BOX-2': { paso_por_registrar } }) };
    expect(people(input(owed))).toEqual(['Falta registrar quién pasó a BOX-2']);
    expect(people(input({ ...owed, cola: [c1()] }))).toEqual(['C1: PAC-1']);
  });
});

describe('without an answer of the bed system', () => {
  const pending = (paciente_id: string) =>
    queueRow({
      paciente_id,
      categoria_triage: 4,
      excedido_min: 0,
      asignacion: assignment({
        clave: paciente_id,
        estado: 'pendiente_de_box',
        pendiente_desde: reloj.hora,
      }),
    });

  test('names who is pending, or counts them, in the header of every view', () => {
    const one = input({ cola: [pending('PAC-5')] });
    expect(urgentPieces(one)).toEqual([
      expect.objectContaining({
        patient: 'PAC-5',
        tone: 'warning',
        text: 'PAC-5 pendiente de box',
      }),
    ]);
    const two = input({ cola: [pending('PAC-5'), pending('PAC-6')] });
    expect(urgent(two)).toEqual(['Pendientes de box: 2']);
  });

  test('the outage says it for everybody, and an ended turn asks nothing', () => {
    const cola = [pending('PAC-5')];
    const down = { ...sistema_camas, estado: 'caido' as const };
    expect(urgent(input({ cola, sistema_camas: down }))).toEqual(['Camas no responde']);
    expect(urgent(input({ cola }, { health: 'terminado' }))).toEqual([]);
  });

  test('how many C2 are late never hides it', () => {
    const cola = [c2('PAC-2', 90), pending('PAC-5')];
    const down = { ...sistema_camas, estado: 'caido' as const };
    expect(urgent(input({ cola }))).toEqual(['PAC-5 pendiente de box', 'C2 atrasadas: 1']);
    expect(urgent(input({ cola, sistema_camas: down }))).toEqual([
      'Camas no responde',
      'C2 atrasadas: 1',
    ]);
  });
});

describe('the board is not up to date', () => {
  test('silent or stuck: says it first, and whoever is urgent is still there', () => {
    const cola = [c1()];
    const silent = input({ cola }, { health: 'sin_datos', heardAt: NOW - 65_000 });
    expect(urgent(silent)).toEqual(['Sin conexión, 1 min', 'C1: PAC-1']);
    const stuck = input({ cola }, { health: 'no_avanza' });
    expect(urgent(stuck)).toEqual(['La hora no avanza: 07:05', 'C1: PAC-1']);
  });

  test('in pause a person waits the same', () => {
    const paused = { reloj: { ...RUNNING, estado: 'en_pausa' as const }, cola: [c1()] };
    expect(urgent(input(paused))).toEqual(['C1: PAC-1']);
  });
});

test.each<[Capacity, string]>([
  ['con_lugar', 'Sin avisos urgentes'],
  ['por_llenarse', 'Sin avisos urgentes'],
  ['sin_llegadas', 'Este turno ya no guarda más llegadas'],
  ['lleno', 'Este turno ya no guarda nada más'],
])('record limit, %s: says it, and a C1 is still there', (estado, expected) => {
  const at = (part: Partial<Board> = {}) =>
    input({ ...part, turno: { ...turno, registros: { estado, quedan: 0 } } });
  expect(people(at())).toEqual([expected]);
  expect(people(at({ cola: [c1()] })).join()).toMatch(/C1/);
});

describe('bed system', () => {
  const line = (part: Partial<Board['sistema_camas']>, cola: Board['cola'] = [], more = {}) =>
    bedsLine(input({ sistema_camas: { ...sistema_camas, ...part }, cola }, more)).text;
  const pending = queueRow({
    asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: reloj.hora }),
  });

  test('never says that it answers before it did', () => {
    expect(line({})).toBe('Camas: sin solicitudes respondidas');
    expect(line({ ultimo_box_a_las: '2026-12-16T06:50' })).toBe('Último box confirmado 06:50');
  });

  test('down: says what to do and how many it leaves without box', () => {
    expect(line({ estado: 'caido' })).toBe('Camas no responde. Elige el box a mano');
    expect(line({ estado: 'caido' }, [pending])).toBe('Camas no responde: 1. Elige el box a mano');
    const down = { sistema_camas: { ...sistema_camas, estado: 'caido' as const } };
    expect(urgent(input(down))).toEqual(['Camas no responde']);
    // Nobody asks for a box in an ended turn.
    expect(urgent(input(down, { health: 'terminado' }))).toEqual([]);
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
    expect(news(shown)).toBe('C2 atrasadas: 2.');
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
    expect(news(shown)).toBe('Camas asignó BOX-3 a PAC-204. Por pasar.');
  });

  test('up to twice the goal it says the goal; past it, twice', () => {
    expect(news(board({ cola: [c2('PAC-2', 20)] }))).toBe('PAC-2, C2, espera más de 10 min.');
  });

  test('who is unclear and what is wrong, each once', () => {
    const por_aclarar = [
      unresolvedRow(),
      unresolvedRow({ paciente_id: 'PAC-302', categoria: 1, eventos: ['EV-0302'] }),
    ];
    const shown = board({ por_aclarar });
    expect(news(shown)).toBe('Por aclarar: PAC-301, triage C2. Por aclarar: PAC-302, triage C1.');
    const [first = ''] = noticeKeys(shown);
    expect(news(shown, [first])).toBe('Por aclarar: PAC-301, triage C2.');
  });

  test('without an answer of the beds it names the person; in an outage, what to do', () => {
    const cola = [
      queueRow({
        excedido_min: 0,
        asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: reloj.hora }),
      }),
    ];
    expect(news(board({ cola }))).toBe('Pendiente de box, camas no contestó: PAC-204.');
    const down = { ...sistema_camas, estado: 'caido' as const };
    expect(news(board({ cola, sistema_camas: down }))).toBe(
      'Camas no responde. Elige el box a mano.',
    );
    // The outage by itself is not news: nobody waits for an answer.
    expect(news(board({ cola: [c1()], sistema_camas: down }))).toBe('C1 esperando: PAC-1, 4 min.');
  });

  test('says apart who got worse here and whose triage came without an arrival', () => {
    const worse = unresolvedRow({
      paciente_id: 'PAC-2',
      causa: 'triage_mas_urgente',
      origen: 'tablero',
      categoria: 2,
    });
    const waiting = queueRow({ paciente_id: 'PAC-2', categoria_triage: 4, excedido_min: 0 });
    const cola = [
      queueRow({ paciente_id: 'PAC-1', categoria_triage: 5, excedido_min: 0 }),
      waiting,
    ];
    expect(news(board({ cola, por_aclarar: [worse] }))).toBe(
      'Por aclarar: PAC-2 empeoró. Triage C4, ahora sería C2.',
    );
    // From another system, or once out of the queue, it is one more to clarify.
    const plain = 'Por aclarar: PAC-2, triage C2.';
    expect(news(board({ cola, por_aclarar: [{ ...worse, origen: 'sistema' }] }))).toBe(plain);
    expect(news(board({ por_aclarar: [worse] }))).toBe(plain);
    const unregistered = unresolvedRow({ causa: 'evento_no_registrado' });
    expect(news(board({ cola, por_aclarar: [unregistered] }))).toBe(
      'Por aclarar: PAC-301, triage C2 sin registrar.',
    );
  });

  test('a box nobody was registered in, only while it is new', () => {
    const paso_por_registrar = { paciente_id: 'PAC-9', hora: reloj.hora, evento: 'e' };
    const shown = board({ boxes: boxes({ 'BOX-2': { paso_por_registrar } }) });
    expect(news(shown)).toBe('Falta registrar quién pasó a BOX-2.');
    expect(news(shown, ['otra'])).toBe('');
  });

  test.each<[string, Partial<Board>, RegExp]>([
    [
      'the hour jumped',
      { reloj: { ...reloj, salto: { desde: '2026-12-16T06:30', hasta: reloj.hora } } },
      /06:30.*07:05/,
    ],
    [
      'the turn is about to end',
      { reloj: { ...reloj, fin: '2026-12-16T07:20' } },
      /^El turno termina a las 07:20\./,
    ],
    [
      'no more arrivals fit',
      { turno: { ...turno, registros: { ...turno.registros, estado: 'sin_llegadas' } } },
      /^Este turno ya no puede guardar más llegadas\./,
    ],
    [
      'nothing else fits',
      { turno: { ...turno, registros: { ...turno.registros, estado: 'lleno' } } },
      /^Este turno llegó a su tope de registros/,
    ],
  ])('of the turn: %s', (_, part, expected) => {
    const shown = board(part);
    expect(news(shown)).toMatch(expected);
    expect(news(shown).match(/\. (?=Este turno|El turno)/g)).toBeNull();
    expect(news(shown, ['otra'])).toBe('');
  });
});

test('the wall says how the beds answer, and how many wait for them', () => {
  const pending = queueRow({
    asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: reloj.hora }),
  });
  const line = (estado: Board['sistema_camas']['estado'], cola = [pending], more = {}) =>
    bedsLine(input({ cola, sistema_camas: { ...sistema_camas, estado } }, more));
  expect(line('con_fallas')).toEqual({ text: 'Camas falla al responder: 1' });
  expect(line('con_fallas', [])).toEqual({ text: 'Camas falla al responder' });
  expect(line('caido')).toEqual({
    tone: 'danger',
    text: 'Camas no responde: 1. Elige el box a mano',
  });
  const ended = { health: 'terminado' as const };
  expect(line('caido', [pending], ended)).toEqual({
    text: '1 pendiente de box: extiende el turno',
  });
  expect(line('caido', [], ended).text).not.toContain('pendiente');
});

test('a wall counts what is urgent and never names it: nobody can scroll there', () => {
  const cola = [c1(), c1('PAC-2'), c2('PAC-3', 41), c2('PAC-4', 12), c2('PAC-5', 5)];
  const por_aclarar = [unresolvedRow({ categoria: 1 })];
  const shown = read(counters(input({ cola, por_aclarar }).pending));
  expect(shown).toEqual(['C1: 2', 'Por aclarar: 1', 'C2 atrasadas: 2']);
  expect(counters(input().pending)).toEqual([]);
});
