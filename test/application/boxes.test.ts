import { expect, test } from 'vitest';
import type { Board, BoxView } from '../../src/contract.ts';
import { careStart, discharge, emptyTurn, keyFor, time, waiting } from './support.ts';

const LISTED = ['BOX-1', 'BOX-2', 'BOX-3', 'BOX-4', 'BOX-5', 'BOX-6', 'BOX-7', 'BOX-8'];
const names = ({ boxes }: Board) => boxes.map(({ box }) => box);
const boxOf = ({ boxes }: Board, name: string): BoxView | undefined =>
  boxes.find(({ box }) => box === name);

test('los ocho figuran siempre, aunque no haya nadie', () => {
  const { board } = emptyTurn();
  expect(board().boxes).toEqual(
    LISTED.map((box) => ({
      box,
      en_atencion: [],
      asignado_a: [],
      sin_uso: [],
      paso_por_registrar: null,
    })),
  );
});

test('muestra a todos los que figuran en un box, también con otras mayúsculas', () => {
  const { send, board } = emptyTurn();
  send(...waiting('P', '06:00'), ...waiting('Q', '06:00'), ...waiting('R', '06:00'));
  send(careStart('I1', '06:05', 'P', 'box-1'), careStart('I2', '06:03', 'Q', 'BOX-1'));
  send(careStart('I3', '06:04', 'R', 'BOX-2'), discharge('A', '06:05', 'R'));
  expect(names(board())).toEqual(LISTED);
  expect(boxOf(board(), 'BOX-1')?.en_atencion).toEqual(['Q', 'P']);
  expect(boxOf(board(), 'BOX-2')?.en_atencion).toEqual([]);
});

test('el sistema de camas sabe quién está en cada box y qué solicitudes ya no esperan', async () => {
  const turn = emptyTurn();
  const { send, app, turnId, timers, beds } = turn;
  const use = () => beds.boxUse.get(turnId);
  expect(use()).toEqual({ occupied: [], released: [] });
  send(...waiting('P', '06:00'), ...waiting('Q', '06:00'), ...waiting('R', '06:00'));
  send(careStart('IR', '06:01', 'R', 'BOX-7'));
  for (const name of ['P', 'Q']) app.requestBox(turnId, name);
  // Todavía sin respuesta: su box puede estar reservado.
  expect(use()).toEqual({ occupied: ['BOX-7'], released: [] });
  await timers.advance(0);
  expect(use()?.released).toEqual([]);

  const passTo = (box: string, name: string) => {
    const visita = turn.board().cola.find((row) => row.paciente_id === name)?.visita;
    return app.startCare(turnId, name, { visita, box }).response.evento_anulable ?? '';
  };
  passTo('BOX-1', 'P');
  const elsewhere = passTo('BOX-5', 'Q');
  expect(use()?.occupied.toSorted()).toEqual(['BOX-1', 'BOX-5', 'BOX-7']);
  expect(use()?.released).toEqual([keyFor('P'), keyFor('Q')]);

  // Anulado su paso, Q vuelve a la cola y su box la espera otra vez.
  app.annul(turnId, elsewhere, { motivo: 'no_entro' });
  expect(use()?.occupied.toSorted()).toEqual(['BOX-1', 'BOX-7']);
  expect(use()?.released).toEqual([keyFor('P')]);
  send(discharge('A', turn.board().reloj.hora.slice(11, 16), 'R'));
  expect(use()?.occupied).toEqual(['BOX-1']);
});

test('uno fuera de la lista aparece mientras alguien figure ahí, en orden natural', () => {
  const { send, board } = emptyTurn();
  send(...waiting('P', '06:00'), ...waiting('Q', '06:00'));
  send(careStart('I1', '06:05', 'P', 'BOX-10'), careStart('I2', '06:05', 'Q', 'BOX-9'));
  expect(names(board())).toEqual([...LISTED, 'BOX-9', 'BOX-10']);
  send(discharge('A', '06:10', 'P'));
  expect(names(board())).toEqual([...LISTED, 'BOX-9']);
});

test('dice a quién se lo asignaron y no ha pasado, y qué asignación quedó sin uso', async () => {
  const { send, board, app, turnId, timers } = emptyTurn();
  send(...waiting('P', '06:00'));
  app.requestBox(turnId, 'P');
  await timers.advance(0);
  expect(boxOf(board(), 'BOX-1')).toMatchObject({
    en_atencion: [],
    asignado_a: ['P'],
    sin_uso: [],
  });
  send(careStart('I', '06:05', 'P', 'BOX-3'));
  expect(boxOf(board(), 'BOX-1')).toMatchObject({
    asignado_a: [],
    sin_uso: [{ paciente_id: 'P', clave: keyFor('P') }],
  });
  expect(boxOf(board(), 'BOX-3')?.en_atencion).toEqual(['P']);
  app.confirmRelease(turnId, keyFor('P'));
  expect(boxOf(board(), 'BOX-1')?.sin_uso).toEqual([]);
});

test('en atención: primero quien más lleva, con su box, su triage y sus minutos', () => {
  const { send, advanceTo } = emptyTurn();
  send(...waiting('A', '06:00', 4), ...waiting('B', '06:00', 2), ...waiting('C', '06:00'));
  send(careStart('IA', '06:20', 'A', 'BOX-2'), careStart('IB', '06:10', 'B', 'BOX-1'));
  expect(advanceTo('06:50').en_atencion).toEqual([
    {
      paciente_id: 'B',
      visita: 'B-llegada:0',
      evento_anulable: null,
      box: 'BOX-1',
      categoria_triage: 2,
      desde: time('06:10'),
      minutos: 40,
    },
    {
      paciente_id: 'A',
      visita: 'A-llegada:0',
      evento_anulable: null,
      box: 'BOX-2',
      categoria_triage: 4,
      desde: time('06:20'),
      minutos: 30,
    },
  ]);
});
