import { expect, test } from 'vitest';
import { originOf } from '../../src/application/origin.ts';
import { emptyTurn, triage, waiting } from './support.ts';

test.each([
  ['tablero-1', 'tablero'],
  ['TABLERO-1', 'tablero'],
  ['SIM-A-1', 'simulacion'],
  ['sim-a-1', 'simulacion'],
  ['EV-tablero-1', 'sistema'],
  ['SIMPLE', 'sistema'],
])('%s lo informó: %s', (id, origin) => {
  expect(originOf(id)).toBe(origin);
});

test('cada evento recibido dice su origen, y cada fila, la visita de esa hora', () => {
  const { send, board, app, turnId } = emptyTurn();
  send(...waiting('P', '07:00'), triage('T', '07:00', 3, 'Q'));
  expect(board().eventos_recientes.map(({ origen }) => origen)).toEqual([
    'sistema',
    'sistema',
    'sistema',
  ]);
  expect(app.queue(turnId, '2026-12-16T07:00').cola).toMatchObject([{ visita: 'P-llegada:0' }]);
});
