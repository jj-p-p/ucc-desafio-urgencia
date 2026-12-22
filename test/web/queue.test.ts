import { describe, expect, test } from 'vitest';
import type { Board, QueueRow } from '../../src/contract.ts';
import { pendingOf } from '../../web/src/lib/pending.ts';
import {
  actionOf,
  clashOf,
  type Done,
  filterRows,
  marksOf,
  needsReason,
  type RowContext,
  withDone,
} from '../../web/src/lib/queue.ts';
import { assignment, board, boxes, queueRow, unresolvedRow } from './sample.ts';

const { sistema_camas } = board();
const DOWN = { ...sistema_camas, estado: 'caido' } as const;

const person = (paciente_id: string, categoria: 1 | 2 | 3 | 4 | 5, part: Partial<QueueRow> = {}) =>
  queueRow({ paciente_id, categoria_triage: categoria, categoria_efectiva: categoria, ...part });
const holding = (box: string) => assignment({ estado: 'asignado', box, clave: `k-${box}` });
const waiting = assignment({ estado: 'pendiente_de_box', pendiente_desde: '2026-12-16T07:00' });

const context = (part: Partial<Board> = {}, more: Partial<RowContext> = {}): RowContext => ({
  board: board(part),
  ended: false,
  ...more,
});
const texts = (row: QueueRow, from = context()) => marksOf(row, from).map(({ text }) => text);

describe('marks of a row', () => {
  test('a box that somebody else is in is said before moving anybody, never as free', () => {
    const row = person('PAC-1', 3, { asignacion: holding('BOX-1') });
    const taken = context({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-9'] } }) });
    expect(texts(row, taken)).toEqual(['BOX-1 lo usa PAC-9']);
    expect(marksOf(row, taken)[0]?.tone).toBe('warning');
    const two = context({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-8', 'PAC-9'] } }) });
    expect(texts(row, two)).toEqual(['en BOX-1 hay 2 personas']);
    const shared = context({ boxes: boxes({ 'BOX-1': { asignado_a: ['PAC-1', 'PAC-7'] } }) });
    expect(texts(row, shared)).toEqual(['BOX-1 también espera a PAC-7']);
    // Alone in it, the button already says the box.
    expect(texts(row)).toEqual([]);
  });

  test('the box is found whatever the case of its code', () => {
    const row = person('PAC-1', 3, { asignacion: holding('box-1') });
    const from = board({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-1', 'PAC-9'] } }) });
    expect(clashOf(row, from)).toEqual({ inside: ['PAC-9'], shared: null });
  });

  test.each<[string, Partial<QueueRow>, boolean, string[]]>([
    ['nothing to say', {}, false, []],
    ['raised', { escalada: true }, false, ['sube a C3 por espera']],
    ['pending', { asignacion: waiting }, false, ['pendiente de box']],
    ['pending, ended', { asignacion: waiting }, true, ['quedó sin box']],
    [
      'refused',
      { asignacion: assignment({ estado: 'requiere_revision' }) },
      false,
      ['pendiente de box'],
    ],
    [
      'moved by mistake',
      { paso_por_registrar: { box: 'BOX-2', hora: '2026-12-16T07:00', evento: 'e' } },
      false,
      ['se anuló su paso a BOX-2'],
    ],
  ])('%s', (_, part, ended, expected) => {
    expect(texts(person('PAC-1', 3, part), context({}, { ended }))).toEqual(expected);
  });

  test('a more urgent triage without effect goes first, with who said it', () => {
    const row = person('PAC-1', 3, { escalada: true });
    const unclear = (origen: 'tablero' | 'sistema') =>
      context({
        por_aclarar: [
          unresolvedRow({
            paciente_id: 'PAC-1',
            causa: 'triage_mas_urgente',
            categoria: 2,
            hora_categoria: '2026-12-16T07:02',
            origen,
          }),
        ],
      });
    expect(texts(row, unclear('tablero'))).toEqual([
      'empeoró: sería C2, 07:02',
      'sube a C3 por espera',
    ]);
    expect(texts(row, unclear('sistema'))[0]).toBe('C2 por aclarar, 07:02');
  });

  test('a request refused for being too many at once is told on its row', () => {
    const refused = new Set(['PAC-1']);
    expect(texts(person('PAC-1', 3), context({}, { refused }))).toEqual([
      'no se pidió: muchas a la vez',
    ]);
  });
});

describe('the one action of a row', () => {
  const read = (row: QueueRow, from = context()) => {
    const { tipo, text } = actionOf(row, from);
    return [tipo, text];
  };
  const mine = person('PAC-1', 3, { asignacion: holding('BOX-1') });

  test('ask for a box, wait for it, go in: one step at a time', () => {
    expect(read(person('PAC-1', 3))).toEqual(['pedir', 'Pedir box']);
    expect(read(person('PAC-1', 3, { asignacion: assignment() }))).toEqual([
      'buscando',
      'Buscando box…',
    ]);
    expect(read(mine)).toEqual(['mover', 'Pasar a BOX-1']);
    expect(actionOf(mine, context()).box).toBe('BOX-1');
  });

  test('without an answer of the beds, somebody chooses', () => {
    for (const asignacion of [waiting, assignment({ estado: 'requiere_revision' })]) {
      expect(read(person('PAC-1', 3, { asignacion }))).toEqual(['pasar', 'Elegir box']);
    }
    for (const category of [1, 3] as const) {
      expect(read(person('PAC-1', category), context({ sistema_camas: DOWN }))).toEqual([
        'pasar',
        'Elegir box',
      ]);
    }
  });

  test('with somebody in their box, an empty one that waits for nobody', () => {
    const taken = { 'BOX-1': { en_atencion: ['PAC-9'] }, 'BOX-2': { asignado_a: ['PAC-7'] } };
    expect(read(mine, context({ boxes: boxes(taken) }))).toEqual(['mover', 'Pasar a BOX-3']);
  });

  test('an empty box that waits for somebody behind them is theirs first', () => {
    const names = [3, 4, 5, 6, 7, 8].map((number) => `BOX-${number}`);
    const taken = {
      ...Object.fromEntries(names.map((box) => [box, { en_atencion: [`en-${box}`] }])),
      'BOX-1': { en_atencion: ['PAC-9'] },
      'BOX-2': { asignado_a: ['PAC-7'] },
    };
    const ahead = person('PAC-7', 2, { asignacion: holding('BOX-2') });
    const behind = person('PAC-7', 4, { asignacion: holding('BOX-2') });
    const from = (cola: QueueRow[]) => context({ cola, boxes: boxes(taken) });
    expect(read(mine, from([mine, behind]))).toEqual(['mover', 'Pasar a BOX-2']);
    expect(read(mine, from([ahead, mine]))).toEqual(['esperar', 'Espera BOX-1']);
  });

  test('each empty box is offered to one person, in the order of the queue', () => {
    const names = [1, 2, 5, 6, 7, 8].map((number) => `BOX-${number}`);
    const taken = Object.fromEntries(names.map((box) => [box, { en_atencion: [`en-${box}`] }]));
    const cola = ['A', 'B', 'C'].map((code) => person(code, 3, { asignacion: holding('BOX-1') }));
    const from = context({ cola, boxes: boxes(taken) });
    expect(cola.map((row) => read(row, from)[1])).toEqual([
      'Pasar a BOX-3',
      'Pasar a BOX-4',
      'Espera BOX-1',
    ]);
  });

  test('with every box in use they wait, and only a C1 may share one', () => {
    const names = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => `BOX-${number}`);
    const full = Object.fromEntries(names.map((box) => [box, { en_atencion: [`en-${box}`] }]));
    const from = context({ boxes: boxes(full) });
    expect(read(mine, from)).toEqual(['esperar', 'Espera BOX-1']);
    const urgent = person('PAC-1', 1, { asignacion: holding('BOX-1') });
    expect(read(urgent, from)).toEqual(['pasar', 'Elegir box']);
  });

  test('says why, only when the box is not simply theirs', () => {
    const reason = (row: QueueRow, from = context()) => needsReason(row, actionOf(row, from));
    const taken = context({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-9'] } }) });
    expect(reason(mine)).toBe(false);
    expect(reason(person('PAC-1', 3))).toBe(false);
    expect(reason(mine, taken)).toBe(true);
    expect(reason(person('PAC-1', 3, { asignacion: waiting }))).toBe(true);
  });

  test('a box in use is never one click away', () => {
    const shared = context({ boxes: boxes({ 'BOX-1': { asignado_a: ['PAC-1', 'PAC-7'] } }) });
    expect(read(mine, shared)).toEqual(['mover', 'Pasar a BOX-1']);
    const paso_por_registrar = { paciente_id: 'PAC-5', hora: '2026-12-16T07:00', evento: 'e' };
    const owed = context({ boxes: boxes({ 'BOX-1': { paso_por_registrar } }) });
    expect(read(mine, owed)).toEqual(['pasar', 'Revisar BOX-1']);
  });

  test('a box with a long name does not push the button', () => {
    const long = person('PAC-1', 3, { asignacion: holding('Reanimación 2') });
    expect(read(long)).toEqual(['mover', 'Pasar a su box']);
  });

  test('an ended turn only registers what already happened', () => {
    for (const asignacion of [null, waiting, holding('BOX-1')]) {
      const row = person('PAC-1', 3, { asignacion });
      expect(read(row, context({}, { ended: true }))).toEqual(['con_hora', 'Registrar con hora']);
    }
  });
});

describe('whoever just moved', () => {
  const rows = ['PAC-1', 'PAC-2', 'PAC-3'].map((code) => person(code, 3));
  const gone = (paciente: string, place: number): Done => ({
    tipo: 'paso',
    paciente,
    box: 'BOX-1',
    event: 'e',
    row: person(paciente, 3),
    place,
    at: 0,
  });
  const read = (shown: readonly QueueRow[], done: Done[]) =>
    withDone(shown, done).map(({ row, done: mark }) => row.paciente_id + (mark ? '*' : ''));

  test('stays in their place, so that nobody else is under the next click', () => {
    const left = rows.filter(({ paciente_id }) => paciente_id !== 'PAC-2');
    expect(read(left, [gone('PAC-2', 1)])).toEqual(['PAC-1', 'PAC-2*', 'PAC-3']);
    expect(read([], [gone('PAC-2', 1)])).toEqual(['PAC-2*']);
  });

  test('two in a row keep both places', () => {
    const last = rows.slice(2);
    expect(read(last, [gone('PAC-2', 1), gone('PAC-1', 0)])).toEqual(['PAC-1*', 'PAC-2*', 'PAC-3']);
  });

  test('is there once, also if the list still has them', () => {
    expect(read(rows, [gone('PAC-2', 1)])).toEqual(['PAC-1', 'PAC-2*', 'PAC-3']);
  });
});

test('each filter shows exactly who its number counts, by triage category', () => {
  const cola = [
    person('PAC-1', 1, { excedido_min: 3, espera_min: 3 }),
    queueRow({ paciente_id: 'PAC-2', categoria_triage: 3, categoria_efectiva: 2 }),
    person('PAC-3', 3, { excedido_min: 0, asignacion: holding('BOX-1') }),
  ];
  const pending = pendingOf(board({ cola }));
  const shown = (filter: Parameters<typeof filterRows>[1]) =>
    filterRows(cola, filter, pending).map(({ paciente_id }) => paciente_id);
  expect(shown('toda')).toEqual(['PAC-1', 'PAC-2', 'PAC-3']);
  expect(shown('c1_y_c2')).toEqual(pending.c1_y_c2.personas);
  expect(shown('excedidas')).toEqual(pending.excedidos.personas);
  expect(shown('con_box')).toEqual(['PAC-3']);
  expect(shown(3)).toEqual(['PAC-2', 'PAC-3']);
  expect(shown(2)).toEqual([]);
});
