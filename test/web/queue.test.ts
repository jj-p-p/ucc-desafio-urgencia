import { describe, expect, test } from 'vitest';
import type { Board, QueueRow } from '../../src/contract.ts';
import { pendingOf } from '../../web/src/lib/pending.ts';
import {
  actionsOf,
  clashOf,
  filterRows,
  type HalfOrText,
  marksOf,
  nowModel,
  type RowContext,
} from '../../web/src/lib/queue.ts';
import { assignment, board, boxes, queueRow, unresolvedRow } from './sample.ts';

const { sistema_camas, turno } = board();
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
    expect(texts(row, taken)).toEqual(['su BOX-1: figura PAC-9']);
    expect(marksOf(row, taken)[0]?.tone).toBe('warning');
    const two = context({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-8', 'PAC-9'] } }) });
    expect(texts(row, two)).toEqual(['su BOX-1: figuran 2 personas']);
    const shared = context({ boxes: boxes({ 'BOX-1': { asignado_a: ['PAC-1', 'PAC-7'] } }) });
    expect(texts(row, shared)).toEqual(['BOX-1 también es de PAC-7']);
    expect(texts(row)).toEqual(['BOX-1, falta pasar']);
  });

  test('the box is found whatever the case of its code', () => {
    const row = person('PAC-1', 3, { asignacion: holding('box-1') });
    const from = board({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-1', 'PAC-9'] } }) });
    expect(clashOf(row, from)).toEqual({ inside: ['PAC-9'], shared: null });
  });

  test.each<[string, Partial<QueueRow>, boolean, string[]]>([
    ['nothing to say', {}, false, []],
    ['raised', { escalada: true }, false, ['subió por espera']],
    ['pending', { asignacion: waiting }, false, ['pendiente de box: camas no contestó']],
    ['pending, ended', { asignacion: waiting }, true, ['quedó sin box confirmado']],
    [
      'refused',
      { asignacion: assignment({ estado: 'requiere_revision' }) },
      false,
      ['camas rechazó la solicitud'],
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
      'subió por espera',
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

describe('actions of a row', () => {
  const both = (row: QueueRow, from = context()) => {
    const { main, second } = actionsOf(row, from);
    return [main.text, second?.text ?? null];
  };

  test('asks for a box first, or moves by hand if beds are down or it is a C1', () => {
    expect(both(person('PAC-1', 3))).toEqual(['Pedir box', 'Pasar a un box…']);
    expect(both(person('PAC-1', 1))).toEqual(['Pasar a un box…', 'Pedir box']);
    expect(both(person('PAC-1', 3), context({ sistema_camas: DOWN }))).toEqual([
      'Pasar a un box…',
      'Pedir box',
    ]);
  });

  test('with a box, names it; if somebody else is in it, it has to be chosen', () => {
    const row = person('PAC-1', 3, { asignacion: holding('BOX-1') });
    expect(both(row)).toEqual(['Pasar a BOX-1', 'Llamar']);
    expect(both(row, context({ boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-9'] } }) }))[0]).toBe(
      'Pasar a un box…',
    );
    const long = person('PAC-1', 3, { asignacion: holding('Reanimación 2') });
    expect(both(long)[0]).toBe('Pasar a su box');
  });

  test('a C1 is taken in person, never called', () => {
    expect(both(person('PAC-1', 1, { asignacion: holding('BOX-1') }))).toEqual([
      'Pasar a BOX-1',
      null,
    ]);
  });

  test('nobody has to wait for the bed system to move somebody', () => {
    const asking = assignment({ intento_actual: 2 });
    expect(both(person('PAC-1', 3, { asignacion: asking }))).toEqual([
      'Pasar a un box…',
      'Intento 2 de 3',
    ]);
    expect(both(person('PAC-1', 3, { asignacion: waiting }))).toEqual([
      'Pasar a un box…',
      'Reintentar',
    ]);
  });

  test('an ended turn only registers what already happened', () => {
    for (const asignacion of [null, waiting, holding('BOX-1')]) {
      const row = person('PAC-1', 3, { asignacion });
      expect(both(row, context({}, { ended: true }))).toEqual(['Registrar con hora', null]);
    }
  });
});

describe('what to do now', () => {
  const now = (part: Partial<Board>) => {
    const from = board(part);
    return nowModel(from, pendingOf(from));
  };
  const read = (half: HalfOrText) =>
    'row' in half
      ? [half.title, half.row.paciente_id, half.main.text, half.primary]
      : [half.title, half.none];

  test('whoever has a box goes first, and the next one without it second', () => {
    const cola = [
      person('PAC-1', 2),
      ...['BOX-3', 'BOX-4', 'BOX-5', 'BOX-6'].map((box, index) =>
        person(`PAC-1${index}`, 3, { asignacion: holding(box) }),
      ),
    ];
    const { first, second } = now({ cola });
    expect(read(first)).toEqual(['Con box, falta pasar', 'PAC-10', 'Pasar a BOX-3', true]);
    expect(first).toMatchObject({ more: 3 });
    expect(read(second)).toEqual(['Falta pedir box', 'PAC-1', 'Pedir box', false]);
  });

  test('if somebody else is in that box, the same person has to choose another', () => {
    const { first } = now({
      cola: [person('PAC-1', 3, { asignacion: holding('BOX-1') })],
      boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-9'] } }),
    });
    expect(read(first)).toEqual(['Con box, falta pasar', 'PAC-1', 'Pasar a un box…', true]);
  });

  test('a C1 without a box is the first thing, whatever else there is', () => {
    const { first, second } = now({
      cola: [person('PAC-1', 1), person('PAC-2', 3, { asignacion: holding('BOX-1') })],
    });
    expect(read(first)).toEqual(['C1 sin box', 'PAC-1', 'Pasar a un box…', true]);
    expect(read(second)).toEqual(['Con box, falta pasar', 'PAC-2', 'Pasar a BOX-1', false]);
  });

  test('without the bed system, the first one is moved by hand', () => {
    const { first } = now({ cola: [person('PAC-1', 3)], sistema_camas: DOWN });
    expect(read(first)).toEqual(['Sin box confirmado', 'PAC-1', 'Pasar a un box…', true]);
  });

  test('nobody with a box: ask for one', () => {
    const { first } = now({ cola: [person('PAC-1', 3)] });
    expect(read(first)).toEqual(['Falta pedir box', 'PAC-1', 'Pedir box', true]);
    expect(read(now({}).first)).toEqual(['Falta pedir box', 'nadie']);
  });

  test('when the simulation decides, no button is filled', () => {
    for (const cola of [
      [person('PAC-1', 1)],
      [person('PAC-1', 3)],
      [person('PAC-1', 3, { asignacion: holding('BOX-1') })],
    ]) {
      const { first, second } = now({ cola, turno: { ...turno, decide: 'simulacion' } });
      expect([first, second]).not.toContainEqual(expect.objectContaining({ primary: true }));
    }
  });

  test('neither who was moved by mistake nor that box are offered again', () => {
    const paso = { box: 'BOX-1', hora: '2026-12-16T07:00', evento: 'tablero-1' };
    const missing = { paciente_id: 'PAC-1', hora: paso.hora, evento: 'tablero-1' };
    const part = {
      cola: [
        person('PAC-1', 2, { paso_por_registrar: paso, asignacion: holding('BOX-1') }),
        person('PAC-2', 2, { asignacion: holding('BOX-1') }),
      ],
      boxes: boxes({ 'BOX-1': { paso_por_registrar: missing } }),
    };
    expect(read(now(part).first)).toEqual([
      'Con box, falta pasar',
      'PAC-2',
      'Pasar a un box…',
      true,
    ]);
    const c1 = now({ ...part, cola: [person('PAC-1', 1, { paso_por_registrar: paso })] });
    expect(c1.missing).toEqual({ box: 'BOX-1' });
    expect(c1.first).toMatchObject({ primary: false });
  });

  test('at most one button is filled', () => {
    const paso = { box: 'BOX-1', hora: '2026-12-16T07:00', evento: 'tablero-1' };
    const people = [null, waiting, holding('BOX-1'), assignment()].flatMap((asignacion) =>
      ([1, 3] as const).flatMap((category) =>
        [null, paso].map((paso_por_registrar) => ({ asignacion, category, paso_por_registrar })),
      ),
    );
    for (const a of people) {
      for (const b of people) {
        for (const sistema of [sistema_camas, DOWN]) {
          const { first, second, missing } = now({
            sistema_camas: sistema,
            cola: [a, b].map(({ category, ...part }, index) =>
              person(`PAC-${index}`, category, part),
            ),
          });
          const filled = [first, second].filter((half) => 'row' in half && half.primary).length;
          expect(filled + (missing ? 1 : 0)).toBeLessThanOrEqual(1);
        }
      }
    }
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
