import { describe, expect, test } from 'vitest';
import {
  arrival,
  careStart,
  discharge,
  emptyTurn,
  officialTurn,
  time,
  triage,
  waiting,
} from './support.ts';

/** P pasó a BOX-4 a las 07:10; el reloj está en pausa a esa hora. */
function inCare() {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('P', '07:00'));
  turn.advanceTo('07:10');
  turn.passTo('BOX-4');
  return turn;
}
type Turn = ReturnType<typeof inCare>;

const rowOf = ({ board }: Pick<Turn, 'board'>) => board().en_atencion[0];

function refusal(turn: Turn, act: () => unknown): string {
  const { version } = turn.board();
  let message = 'se aceptó';
  try {
    act();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(turn.board().version).toBe(version);
  return message;
}

test.each([
  ['08:40', 90, 'en_plazo', { total: 0, atrasadas: 0 }],
  ['08:41', 91, 'por_confirmar', { total: 1, atrasadas: 0 }],
  ['10:10', 180, 'por_confirmar', { total: 1, atrasadas: 0 }],
  ['10:11', 181, 'atrasada', { total: 1, atrasadas: 1 }],
])('a las %s lleva %i minutos en su box: %s', (hour, minutos, salida, counts) => {
  const turn = inCare();
  const { alertas } = turn.board();
  turn.advanceTo(hour);
  expect(rowOf(turn)).toMatchObject({ minutos, salida, confirmada_a_las: null });
  expect(turn.board().resumen.salidas_por_confirmar).toEqual(counts);
  expect(turn.app.handover(turn.turnId).salidas_por_confirmar).toEqual(counts);
  expect(turn.board().alertas).toEqual(alertas);
});

describe('«Sigue aquí»', () => {
  test('la cuenta parte otra vez, queda en el historial y se conserva al reiniciar', () => {
    const turn = inCare();
    turn.advanceTo('10:20');
    const { alertas, cola } = turn.board();
    const metrics = turn.app.metrics(turn.turnId);
    expect(turn.stay()).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_atencion', box: 'BOX-4' } },
    });
    expect(rowOf(turn)).toMatchObject({
      desde: time('07:10'),
      minutos: 190,
      salida: 'en_plazo',
      confirmada_a_las: time('10:20'),
    });
    expect(turn.log().at(-1)).toMatchObject({
      tipo: 'aclaracion',
      paciente_id: 'P',
      hora: time('10:20'),
      detalle: 'P sigue en BOX-4: lo confirmó una persona.',
    });
    expect(turn.board()).toMatchObject({ alertas, cola });
    expect(turn.app.metrics(turn.turnId)).toEqual(metrics);

    turn.advanceTo('11:50');
    expect(rowOf(turn)?.salida).toBe('en_plazo');
    turn.advanceTo('11:51');
    const row = rowOf(turn);
    expect(row).toMatchObject({ salida: 'por_confirmar', confirmada_a_las: time('10:20') });
    const { app } = turn.restart();
    expect(app.board(turn.turnId).en_atencion[0]).toEqual(row);
  });

  test('dos pantallas en el mismo minuto lo anotan una vez; un minuto después, de nuevo', () => {
    const turn = inCare();
    turn.advanceTo('09:00');
    expect(turn.stay().isNew).toBe(true);
    const { version } = turn.board();
    expect(turn.stay().isNew).toBe(false);
    expect(turn.board().version).toBe(version);
    turn.advanceTo('09:01');
    expect(turn.stay().isNew).toBe(true);
    expect(rowOf(turn)?.confirmada_a_las).toBe(time('09:01'));
  });

  test('corregir el box no borra la cuenta; anular el paso sí, aunque vuelva a pasar', () => {
    const turn = inCare();
    turn.advanceTo('09:00');
    turn.stay();
    turn.passTo('BOX-5', { corrige: rowOf(turn)?.evento_anulable });
    expect(rowOf(turn)).toMatchObject({ box: 'BOX-5', confirmada_a_las: time('09:00') });
    turn.undo(rowOf(turn)?.evento_anulable);
    expect(turn.board().en_atencion).toEqual([]);
    expect(turn.board().resumen.salidas_por_confirmar).toEqual({ total: 0, atrasadas: 0 });
    turn.passTo('BOX-5', { hora: time('07:10') });
    expect(rowOf(turn)).toMatchObject({ salida: 'por_confirmar', confirmada_a_las: null });
  });

  test('anular una salida equivocada conserva lo que se había confirmado', () => {
    const turn = inCare();
    turn.advanceTo('09:00');
    turn.stay();
    const { response } = turn.leave();
    expect(turn.board().en_atencion).toEqual([]);
    turn.undo(response.evento_anulable);
    expect(rowOf(turn)?.confirmada_a_las).toBe(time('09:00'));
  });

  test('lo de una persona no cuenta para otra ni para su visita siguiente', () => {
    const turn = inCare();
    turn.send(...waiting('Q', '07:00'));
    turn.passTo('BOX-5', {}, 'Q');
    turn.advanceTo('09:00');
    turn.stay('Q');
    turn.leave('alta', {}, 'Q');
    turn.arrive('Q');
    turn.classify(3, {}, 'Q');
    turn.passTo('BOX-5', {}, 'Q');
    const seen = turn.board().en_atencion.map((row) => [row.paciente_id, row.confirmada_a_las]);
    expect(seen).toEqual([
      ['P', null],
      ['Q', null],
    ]);
  });

  test('si un registro atrasado muestra que volvió después, su paso nuevo parte de cero', () => {
    const turn = inCare();
    turn.advanceTo('08:00');
    turn.stay();
    turn.advanceTo('10:00');
    turn.send(
      discharge('A', '08:30'),
      arrival('L2', '08:40'),
      triage('T2', '08:45', 3),
      careStart('I2', '08:50', 'P', 'BOX-6'),
    );
    expect(rowOf(turn)).toMatchObject({ box: 'BOX-6', minutos: 70, confirmada_a_las: null });
  });

  test('quien no está en un box no puede seguir ahí', () => {
    const turn = inCare();
    const visita = turn.visitOf();
    turn.leave();
    expect(refusal(turn, () => turn.stay('P', visita))).toBe(
      'No se registró nada: P ya salió a las 07:10.',
    );
    turn.send(...waiting('Q', '07:00'));
    expect(refusal(turn, () => turn.stay('Q'))).toBe('No se registró nada: Q está en la cola.');
  });

  test('una pantalla atrasada no confirma un paso que ya se cambió', () => {
    const turn = inCare();
    const visita = turn.visitOf();
    turn.passTo('BOX-5', { corrige: rowOf(turn)?.evento_anulable });
    expect(refusal(turn, () => turn.stay('P', visita))).toContain('los datos de P cambiaron');
  });

  test('con el turno terminado no se registra, y extenderlo lo permite', () => {
    const turn = inCare();
    turn.app.controlClock(turn.turnId, { accion: 'avanzar', hasta: turn.board().reloj.fin });
    expect(refusal(turn, () => turn.stay())).toMatch(
      /^No se registró que P sigue en BOX-4: el turno terminó a las 06:00/,
    );
    turn.extend();
    expect(turn.stay().isNew).toBe(true);
  });
});

test('al final de la jornada de ejemplo quedan 17 salidas por confirmar, 16 atrasadas', () => {
  const turn = officialTurn();
  turn.advanceTo('18:37');
  const { en_atencion, resumen } = turn.board();
  expect(resumen).toMatchObject({
    en_atencion: 18,
    salidas_por_confirmar: { total: 17, atrasadas: 16 },
  });
  expect(en_atencion.filter(({ salida }) => salida === 'en_plazo')).toMatchObject([
    { minutos: 90 },
  ]);
});
