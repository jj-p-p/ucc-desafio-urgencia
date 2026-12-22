import { describe, expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
import {
  alerts,
  arrival,
  assignmentOf,
  careStart,
  emptyTurn,
  errorCode,
  faultyStore,
  officialTurn,
  shortcuts,
  startService,
  time,
  triage,
  waiting,
} from './support.ts';

const FIRST_END = '2026-12-17T06:00';
const SECOND_END = '2026-12-17T18:00';

function messageOf(work: () => unknown): string | null {
  try {
    work();
  } catch (error) {
    if (error instanceof ApplicationError) return error.message;
    throw error;
  }
  return null;
}

/** P (C3) espera desde las 05:00 y el turno está en su fin, las 06:00. */
function endedTurn(options: Parameters<typeof emptyTurn>[0] = {}) {
  const turn = emptyTurn(options);
  turn.send(...waiting('P', '2026-12-17T05:00'));
  turn.advanceTo(FIRST_END);
  return turn;
}

describe('extender', () => {
  test('mueve el fin 12 horas y no cambia nada más', () => {
    const { board, extend, log } = endedTurn();
    const { reloj, version: _, ...before } = board();
    expect(reloj).toMatchObject({ hora: FIRST_END, fin: FIRST_END, estado: 'en_pausa' });
    const { isNew, board: extended } = extend();
    const { version: __, reloj: clock, ...after } = extended;
    expect(isNew).toBe(true);
    expect(clock).toEqual({ ...reloj, fin: SECOND_END });
    expect(after).toEqual(before);
    expect(log().at(-1)).toMatchObject({
      tipo: 'reloj',
      detalle: 'Se extendió el turno 12 horas, hasta las 18:00 del 17-12.',
    });
  });

  test('terminado, queda en pausa y se puede reproducir hasta el fin nuevo', async () => {
    const { app, turnId, board, extend, advanceTo, timers } = endedTurn();
    extend();
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 15 });
    await timers.advance(2_000);
    expect(board().reloj).toMatchObject({ hora: '2026-12-17T06:30', estado: 'en_marcha' });
    expect(advanceTo(SECOND_END).reloj.estado).toBe('en_pausa');
    expect(errorCode(() => advanceTo('2026-12-17T18:01'))).toBe('solicitud_invalida');
  });

  test('antes del fin, el reloj sigue y lo cruza', async () => {
    const { extend, advanceTo, board, timers } = emptyTurn();
    advanceTo('2026-12-17T05:59');
    expect(extend().board.reloj.estado).toBe('en_marcha');
    await timers.advance(3 * 60_000);
    expect(board().reloj).toMatchObject({ hora: '2026-12-17T06:02', estado: 'en_marcha' });
  });

  test('varias pantallas con el mismo fin extienden una sola vez', () => {
    const { extend, board } = endedTurn();
    expect([1, 2, 3].map(() => extend(FIRST_END).isNew)).toEqual([true, false, false]);
    expect(board().reloj.fin).toBe(SECOND_END);
    // Un doble toque atrasado, con otra extensión de por medio.
    extend();
    expect(extend(FIRST_END).isNew).toBe(false);
    expect(extend(SECOND_END).isNew).toBe(false);
    expect(board().reloj.fin).toBe('2026-12-18T06:00');
  });

  test('un fin que nunca fue de este turno no extiende nada', () => {
    const { extend, board, app, turnId } = endedTurn();
    extend();
    const { version } = board();
    for (const other of [time('18:00'), '2026-12-17T12:00', '2026-12-18T06:00']) {
      expect(messageOf(() => extend(other))).toBe(
        'No se extendió el turno: esta pantalla no tenía al día su hora de término. Actualiza la página y revisa hasta cuándo sigue.',
      );
      expect(errorCode(() => extend(other))).toBe('solicitud_invalida');
    }
    for (const body of [null, {}, { fin: '06:00' }]) {
      expect(errorCode(() => app.extend(turnId, body))).toBe('solicitud_invalida');
    }
    expect(board().version).toBe(version);
  });

  test('se admiten 100 extensiones; la 101, no', () => {
    const { extend, board } = endedTurn();
    for (let times = 0; times < 100; times++) extend();
    expect(errorCode(() => extend())).toBe('limite_del_turno');
    expect(messageOf(() => extend())).toBe(
      'No se extendió el turno: ya se extendió 100 veces, que es el máximo. Termina a las 06:00 del 05-02. Lo que ocurra después, regístralo en un turno nuevo.',
    );
    // Quien repite la última ve que ya estaba.
    expect(extend('2027-02-04T18:00').isNew).toBe(false);
    expect(board().reloj.fin).toBe('2027-02-05T06:00');
  });

  test('no pasa del final del calendario', () => {
    const { app } = startService();
    const { turno_id } = app.createTurn({ datos: 'vacio', inicio: '9999-12-30T20:00' }).turno;
    expect(errorCode(() => app.extend(turno_id, { fin: '9999-12-31T20:00' }))).toBe(
      'solicitud_invalida',
    );
  });

  test('si no se puede guardar, lo dice con el fin que sigue vigente', () => {
    const faulty = faultyStore();
    const { extend, board } = endedTurn({ store: faulty.store });
    faulty.fail('appendOrder');
    expect(errorCode(() => extend())).toBe('error_interno');
    expect(messageOf(() => extend())).toBe(
      'No se extendió el turno: algo falló en la aplicación. El fin sigue a las 06:00 del 17-12. Intenta otra vez.',
    );
    faulty.fail(null);
    expect(board().reloj.fin).toBe(FIRST_END);
  });

  test('la jornada de ejemplo extendida da la misma cola y los mismos avisos', () => {
    const { advanceTo, extend } = officialTurn();
    const before = advanceTo(FIRST_END);
    const { board } = extend();
    expect(board.cola).toEqual(before.cola);
    expect(board.alertas).toEqual(before.alertas);
    expect(board.resumen).toEqual(before.resumen);
  });
});

describe('lo que se recibió con una hora posterior al fin', () => {
  const late = '2026-12-17T07:00';
  const refused =
    'No se registró la llegada de Q, de las 07:00: cuando se recibió, el turno terminaba antes. Regístralo otra vez con esa misma hora.';

  test('sigue rechazado al extender, al llegar un atrasado y al reiniciar; con otro código entra', () => {
    const turn = endedTurn();
    const event = arrival('TARDE', late, 'Q');
    expect(turn.send(event)).toMatchObject([
      { resultado: 'rechazado', codigo_rechazo: 'fuera_de_ventana' },
    ]);
    turn.extend();
    turn.advanceTo('2026-12-17T08:00');
    // Rehace la cola desde antes.
    turn.send(...waiting('R', '2026-12-17T05:30'));

    const later = turn.restart();
    const again = shortcuts(later, turn.turnId);
    for (const { board, send } of [turn, again]) {
      expect(board().esperando_triage).toEqual([]);
      expect(board().por_aclarar).toMatchObject([
        { paciente_id: 'Q', causa: 'fuera_de_ventana', mensaje: refused },
      ]);
      expect(send(event)).toMatchObject([
        { resultado: 'duplicado', codigo_rechazo: 'fuera_de_ventana', motivo: refused },
      ]);
    }
    again.send(arrival('OTRO', late, 'Q'));
    expect(again.board().esperando_triage).toMatchObject([{ paciente_id: 'Q' }]);
    expect(again.board().por_aclarar).toEqual([]);
  });

  test('lo que se reciba después de extender ya cabe, también al reiniciar', () => {
    const turn = endedTurn();
    turn.extend();
    turn.send(arrival('L', late, 'Q'), triage('T', late, 2, 'Q'));
    const { board } = shortcuts(turn.restart(), turn.turnId);
    expect(board().cola.map(({ paciente_id }) => paciente_id)).toEqual(['Q', 'P']);
    expect(board().reloj).toMatchObject({ hora: late, fin: SECOND_END });
  });
});

describe('box', () => {
  test('una solicitud pendiente se retoma sola con la misma clave', async () => {
    const turn = emptyTurn();
    turn.app.controlClock(turn.turnId, { accion: 'pausar' });
    turn.send(...waiting('P', '2026-12-17T05:00'));
    turn.beds.reply = () => 503;
    turn.app.requestBox(turn.turnId, 'P');
    await turn.timers.advance(750);
    turn.advanceTo(FIRST_END);
    turn.beds.reply = () => 'ok';
    await turn.timers.advance(60_000);
    expect(assignmentOf(turn.board())?.estado).toBe('pendiente_de_box');
    turn.extend();
    expect(alerts(turn.board(), 'pendiente_de_box')).toMatchObject([
      { mensaje: expect.stringContaining('la solicitud se repite sola') },
    ]);
    await turn.timers.advance(60_000);
    expect(assignmentOf(turn.board())?.estado).toBe('asignado');
    expect(new Set(turn.beds.keys).size).toBe(1);
  });

  test('si camas lo da después del fin, el historial dice qué hacer con él', async () => {
    const turn = emptyTurn();
    turn.app.controlClock(turn.turnId, { accion: 'pausar' });
    turn.send(...waiting('P', '2026-12-17T05:00'));
    turn.app.requestBox(turn.turnId, 'P');
    turn.advanceTo(FIRST_END);
    await turn.timers.advance(0);
    expect(turn.log().at(-1)).toMatchObject({
      tipo: 'asignacion',
      estado_nuevo: 'asignado',
      detalle:
        'El sistema de camas asignó BOX-1 a P, pero falta registrar su paso. Si pasó antes del fin, regístralo con su hora. Si no, extiende el turno: su box se conserva.',
    });
    turn.extend();
    expect(assignmentOf(turn.board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
  });
});

describe('cada vez que termina', () => {
  test('queda una entrada con quiénes quedaron, y ninguna más hasta el fin siguiente', () => {
    const turn = emptyTurn();
    turn.send(
      ...waiting('P', '07:00'),
      ...waiting('Q', '07:00'),
      careStart('I', '07:10', 'Q', 'BOX-1'),
      arrival('L', '07:20', 'R'),
    );
    const ends = () => turn.log().filter(({ detalle }) => detalle.startsWith('El turno terminó'));
    turn.advanceTo(FIRST_END);
    expect(ends().map(({ detalle }) => detalle)).toEqual([
      'El turno terminó a las 06:00. En la cola: 1. Esperando triage: 1. En atención: 1. Solicitudes sin box: 0.',
    ]);
    turn.send(arrival('ATRASADA', '08:00', 'S'));
    turn.advanceTo(FIRST_END);
    turn.restart();
    expect(ends()).toHaveLength(1);
    turn.extend();
    turn.advanceTo(SECOND_END);
    expect(ends().at(-1)?.detalle).toBe(
      'El turno terminó a las 18:00. En la cola: 1. Esperando triage: 2. En atención: 1. Solicitudes sin box: 0.',
    );
  });
});
