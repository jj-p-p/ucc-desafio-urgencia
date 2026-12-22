import { describe, expect, test } from 'vitest';
import {
  alerts,
  assignmentOf,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  keyFor,
  officialTurn,
  patients,
  time,
  triage,
  waiting,
} from './support.ts';

const MINUTE = 60_000;

/** Turno en pausa a las 08:00. P espera desde las 06:00 y Q desde las 06:30, los dos en C3. */
function pausedTurn() {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('P', '06:00'), ...waiting('Q', '06:30'));
  turn.advanceTo('08:00');
  return turn;
}
type Turn = ReturnType<typeof pausedTurn>;

const undoableOf = ({ app, turnId }: Turn, patientId = 'P') =>
  app.patient(turnId, patientId).evento_anulable;

const requestsOf = ({ app, turnId }: Turn, patientId = 'P') =>
  app.patient(turnId, patientId).asignaciones;

/** El mensaje con que se rechaza, tras comprobar que no cambió nada. */
function refusal(turn: Turn, order: () => unknown): string {
  const { version } = turn.board();
  let message = 'se aceptó';
  try {
    order();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(errorCode(order)).toBe('estado_no_permite');
  expect(turn.board().version).toBe(version);
  return message;
}

describe('anular el paso a un box', () => {
  test('vuelve a su lugar con toda su espera, sin repetir avisos', () => {
    const turn = pausedTurn();
    const before = turn.board();
    const noticed = (type: string) => turn.log().filter(({ tipo }) => tipo === type).length;
    const overdue = noticed('tiempo_excedido');
    turn.passTo('BOX-1');
    const eventId = undoableOf(turn);
    expect(turn.board().en_atencion).toMatchObject([{ evento_anulable: eventId }]);
    turn.advanceTo('08:05');

    expect(turn.undo(eventId)).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_cola', visita: 'P-llegada:1' }, evento_anulable: null },
    });
    const { cola, en_atencion } = turn.board();
    expect(en_atencion).toEqual([]);
    expect(cola[0]).toMatchObject({
      ...before.cola[0],
      espera_min: 125,
      excedido_min: 65,
      escalada: true,
      categoria_efectiva: 2,
      motivo: expect.any(String),
      visita: 'P-llegada:1',
    });
    expect(noticed('tiempo_excedido')).toBe(overdue);
    const { historial } = turn.app.patient(turn.turnId, 'P');
    expect(historial.filter(({ tipo }) => tipo === 'anulacion')).toMatchObject([
      {
        detalle: 'P volvió a la cola a las 08:05, con toda su espera: se anuló su paso a BOX-1.',
        origen: 'tablero',
        registrada_a_las: time('08:05'),
      },
    ]);
  });

  test('sobrevive a un reinicio y deja de contar en lo recibido y en las métricas', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    const eventId = undoableOf(turn);
    turn.undo(eventId);
    const { version: _, ...before } = turn.board();
    const { app } = turn.restart();
    const { version: __, ...after } = app.board(turn.turnId);
    expect({ ...after, arranque: before.arranque, turno: before.turno }).toEqual(before);
    expect(after.eventos_recientes[0]).toMatchObject({
      event_id: eventId,
      resultado: 'aceptado',
      vigente: { aceptado: false, anulado: true, codigo_rechazo: null },
    });
    expect(app.metrics(turn.turnId).eventos).toMatchObject({ aceptados: 4, anulados: 1 });
    expect(
      errorCode(() => app.annul(turn.turnId, eventId ?? '', { motivo: 'no_entro' })),
    ).toBeNull();
  });

  test('una confirmación abierta desde antes ya no lo vuelve a pasar', () => {
    const turn = pausedTurn();
    const visita = turn.visitOf();
    turn.passTo('BOX-1');
    turn.undo(undoableOf(turn));
    expect(refusal(turn, () => turn.passTo('BOX-1', { visita }))).toBe(
      'No se registró nada: los datos de P cambiaron. P está en la cola. Abre P antes de seguir.',
    );
    expect(turn.passTo('BOX-1').isNew).toBe(true);
  });

  test('repetida responde que ya estaba; si volvió a pasar, dice dónde figura', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    const eventId = undoableOf(turn);
    turn.undo(eventId);
    expect(turn.undo(eventId).isNew).toBe(false);
    turn.passTo('BOX-2');
    expect(refusal(turn, () => turn.undo(eventId))).toBe(
      'No se anuló nada: ese registro de P ya se había anulado o corregido. P figura en atención en BOX-2 desde las 08:00. Abre P si falta corregir algo.',
    );
  });

  test('si otro sistema ya lo había informado, sigue en atención donde dijo', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    const eventId = undoableOf(turn);
    turn.send(careStart('EXTERNO', '08:02', 'P', 'BOX-3'));
    expect(turn.undo(eventId)).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_atencion', box: 'BOX-3' }, evento_anulable: null },
    });
    expect(turn.log().findLast(({ tipo }) => tipo === 'anulacion')?.detalle).toBe(
      'Se anuló el paso a BOX-1 de P, de las 08:00.',
    );
    expect(turn.undo(eventId).isNew).toBe(false);
  });

  test('con el turno terminado también se corrige', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    turn.advanceTo('2026-12-17T06:00');
    expect(turn.undo(undoableOf(turn)).isNew).toBe(true);
    expect(patients(turn.board())).toContain('P');
  });
});

describe('qué solicitud le queda', () => {
  test('usó su box: lo conserva, con la misma clave y sin pedir otro', async () => {
    const turn = pausedTurn();
    turn.app.requestBox(turn.turnId, 'P');
    await turn.timers.advance(0);
    turn.passTo('box-1');
    expect(requestsOf(turn)).toMatchObject([{ estado: 'cerrada', box: 'BOX-1' }]);
    turn.undo(undoableOf(turn));
    expect(assignmentOf(turn.board())).toMatchObject({
      estado: 'asignado',
      box: 'BOX-1',
      clave: keyFor('P'),
    });
    await turn.timers.advance(5 * MINUTE);
    expect(turn.beds.keys).toEqual([keyFor('P')]);
  });

  test('pasó a otro: recupera el suyo y termina el aviso del box sin uso', async () => {
    const turn = pausedTurn();
    turn.app.requestBox(turn.turnId, 'P');
    await turn.timers.advance(0);
    turn.passTo('BOX-5');
    expect(alerts(turn.board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
    turn.undo(undoableOf(turn));
    expect(assignmentOf(turn.board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
    expect(alerts(turn.board(), 'box_sin_uso')).toMatchObject([{ vigente: false }]);
  });

  test('pasó sin respuesta de camas: se retoma sola con la misma clave', async () => {
    const turn = pausedTurn();
    turn.app.controlSimulator(turn.turnId, { caido: true });
    turn.app.requestBox(turn.turnId, 'P');
    await turn.timers.advance(MINUTE);
    turn.passTo('BOX-5');
    turn.undo(undoableOf(turn));
    expect(assignmentOf(turn.board())).toMatchObject({ estado: 'pendiente_de_box' });
    turn.app.controlSimulator(turn.turnId, { caido: false });
    await turn.timers.advance(MINUTE);
    expect(assignmentOf(turn.board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
    expect(new Set(turn.beds.keys)).toEqual(new Set([keyFor('P')]));
    expect(turn.beds.boxes.size).toBe(1);
  });

  test('su box ya se marcó como revisado: no vuelve ni se pide otro', async () => {
    const turn = pausedTurn();
    turn.app.requestBox(turn.turnId, 'P');
    await turn.timers.advance(0);
    turn.passTo('BOX-5');
    turn.app.confirmRelease(turn.turnId, keyFor('P'));
    turn.undo(undoableOf(turn));
    const board = turn.board();
    expect(assignmentOf(board)).toMatchObject({ estado: 'cerrada', box: 'BOX-1' });
    expect(board.siguiente_sin_box).toBe('Q');
    expect(refusal(turn, () => turn.app.requestBox(turn.turnId, 'P'))).toBe(
      'No se pidió box para P: camas daría otra vez BOX-1, que ya se marcó como revisado. Sigue en la cola: elige el box a mano.',
    );
    expect(turn.passTo('BOX-2').isNew).toBe(true);
  });
});

describe('anular otros pasos', () => {
  test('la llegada: ya no figura, y se puede registrar de nuevo', () => {
    const turn = pausedTurn();
    turn.arrive('NUEVA');
    const eventId = undoableOf(turn, 'NUEVA');
    expect(turn.board().esperando_triage).toMatchObject([{ evento_anulable: eventId }]);
    expect(turn.undo(eventId).response).toEqual({ episodio: null, evento_anulable: null });
    expect(turn.board().esperando_triage).toEqual([]);
    expect(turn.undo(eventId).isNew).toBe(false);
    expect(turn.arrive('NUEVA').isNew).toBe(true);
    expect(refusal(turn, () => turn.undo(eventId))).toContain('NUEVA espera triage.');
  });

  test('la llegada de quien volvió deja a la vista su visita anterior', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    turn.leave();
    turn.arrive();
    expect(turn.undo(undoableOf(turn)).response).toMatchObject({
      episodio: { episodio: 1, etapa: 'alta' },
      evento_anulable: expect.stringMatching(/^tablero-/),
    });
  });

  test('el triage: espera triage otra vez; con box pedido, no se anula', () => {
    const turn = pausedTurn();
    turn.arrive('NUEVA');
    turn.classify(2, {}, 'NUEVA');
    const eventId = undoableOf(turn, 'NUEVA');
    turn.app.requestBox(turn.turnId, 'NUEVA');
    expect(refusal(turn, () => turn.undo(eventId))).toBe(
      'No se anuló el triage de NUEVA: ya tiene box pedido. Sigue en la cola. Si la categoría está mal o el triage era de otra persona, haz el triage de NUEVA y usa Cambiar categoría.',
    );
    turn.classify(3, {}, 'Q');
    turn.arrive('OTRA');
    turn.classify(4, {}, 'OTRA');
    expect(turn.undo(undoableOf(turn, 'OTRA'))).toMatchObject({
      response: { episodio: { etapa: 'esperando_triage', categoria_triage: null } },
    });
  });

  test('la salida: vuelve a figurar en atención en su box', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    turn.leave('hospitalizacion');
    expect(turn.undo(undoableOf(turn)).response.episodio).toMatchObject({
      etapa: 'en_atencion',
      box: 'BOX-1',
      hora_cierre: null,
    });
    // Ahora el último paso es el inicio: se puede seguir retrocediendo.
    expect(turn.undo(undoableOf(turn)).response.episodio).toMatchObject({ etapa: 'en_cola' });
  });
});

describe('lo que no se anula', () => {
  test('un registro con otro posterior', () => {
    const turn = pausedTurn();
    turn.arrive('NUEVA');
    const arrivalId = undoableOf(turn, 'NUEVA');
    turn.classify(3, {}, 'NUEVA');
    expect(refusal(turn, () => turn.undo(arrivalId))).toBe(
      'No se anuló nada: NUEVA tiene un registro posterior. NUEVA está en la cola. Revisa primero ese.',
    );
  });

  test('lo que informó otro sistema o viene de la jornada', () => {
    const turn = pausedTurn();
    expect(undoableOf(turn)).toBeNull();
    expect(refusal(turn, () => turn.undo('P-triage'))).toBe(
      'No se anuló nada: ese registro de P lo informó otro sistema. Corrígelo en ese sistema.',
    );
    const official = officialTurn();
    official.advanceTo('08:00');
    const last = official.board().eventos_recientes[0];
    expect(refusal(official, () => official.undo(last?.event_id))).toBe(
      `No se anuló nada: ese registro de ${last?.evento.paciente_id} es de la jornada o de la simulación. Usa Anular solo en lo que registraste aquí.`,
    );
  });

  test('un registro que no existe, o sin un motivo de la lista', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    expect(errorCode(() => turn.undo('no-existe'))).toBe('no_encontrado');
    expect(() => turn.undo('no-existe')).toThrow('ese registro ya no figura en el turno');
    expect(errorCode(() => turn.undo(undoableOf(turn), 'porque sí'))).toBe('solicitud_invalida');
  });
});

test('una salida de otro sistema tras anular el paso no la saca de la cola', () => {
  const turn = pausedTurn();
  turn.passTo('BOX-1');
  turn.undo(undoableOf(turn));
  turn.send(discharge('A', '08:00'), triage('T9', '08:00', 5));
  expect(patients(turn.board())).toEqual(['P', 'Q']);
});
