import { describe, expect, test } from 'vitest';
import {
  alerts,
  assignmentOf,
  careStart,
  emptyTurn,
  errorCode,
  faultyStore,
  shortcuts,
  waiting,
} from './support.ts';

const FAILED_ROUND = 750;
const PROBE_PAUSE = 15_000;
const ENDED = 'Extiende el turno y pídelo otra vez.';
const LATE = '2026-12-17T05:00';

/** Turno en pausa a las 05:00, a una hora de su fin. */
function lateTurn(options: Parameters<typeof emptyTurn>[0] = {}) {
  const turn = emptyTurn(options);
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.advanceTo('2026-12-17T05:00');
  const end = () => turn.advanceTo('2026-12-17T06:00');
  const request = (name = 'P') => turn.app.requestBox(turn.turnId, name);
  return { ...turn, end, request };
}

describe('órdenes con el turno terminado', () => {
  const END = '2026-12-17T06:00';
  const BEFORE = '2026-12-17T05:59';

  /** Alguien en cada etapa, con todo registrado antes del fin. */
  function endedTurn() {
    const turn = lateTurn();
    turn.arrive('LLEGO');
    turn.send(...waiting('ESPERA', LATE), ...waiting('DENTRO', LATE));
    turn.passTo('BOX-1', {}, 'DENTRO');
    turn.end();
    return turn;
  }
  type Turn = ReturnType<typeof endedTurn>;

  const orders: Array<[string, (turn: Turn, order?: object) => unknown, string]> = [
    ['llegada', (turn, order) => turn.arrive('NUEVA', order), 'la llegada de NUEVA'],
    ['triage', (turn, order) => turn.classify(2, order, 'LLEGO'), 'el triage C2 de LLEGO'],
    [
      'atención',
      (turn, order) => turn.passTo('BOX-2', order, 'ESPERA'),
      'el paso a BOX-2 de ESPERA',
    ],
    ['salida', (turn, order) => turn.leave('alta', order, 'DENTRO'), 'el alta de DENTRO'],
  ];

  test.each(orders)(
    '%s: a la hora del fin no se registra; con una hora anterior, sí',
    (_, run, what) => {
      const turn = endedTurn();
      const { version } = turn.board();
      const message = `No se registró ${what}: el turno terminó a las 06:00. Si ocurrió antes, regístralo con su hora. Si es de ahora, extiende el turno.`;
      expect(() => run(turn)).toThrow(message);
      expect(() => run(turn, { hora: END })).toThrow(message);
      expect(errorCode(() => run(turn))).toBe('estado_no_permite');
      expect(turn.board().version).toBe(version);
      expect(run(turn, { hora: BEFORE })).toMatchObject({ isNew: true });
    },
  );

  test('repetir sin hora lo que ya es así responde que ya estaba', () => {
    const turn = endedTurn();
    const { version } = turn.board();
    expect(turn.arrive('LLEGO').isNew).toBe(false);
    expect(turn.classify(3, {}, 'ESPERA').isNew).toBe(false);
    expect(turn.passTo('BOX-1', {}, 'DENTRO').isNew).toBe(false);
    expect(turn.board().version).toBe(version);
  });

  test('un minuto antes del fin se registra a la hora del turno', () => {
    const turn = lateTurn();
    turn.advanceTo(BEFORE);
    expect(turn.arrive('NUEVA').isNew).toBe(true);
  });
});

describe('box con el turno terminado', () => {
  test('no se pide, tampoco si ya está pendiente o ya tiene uno', async () => {
    const { send, request, end, timers, beds } = lateTurn();
    send(...waiting('P', LATE), ...waiting('CON', LATE), ...waiting('PEND', LATE));
    request('CON');
    await timers.advance(0);
    beds.reply = () => 503;
    request('PEND');
    await timers.advance(FAILED_ROUND);
    end();
    const sent = beds.calls.length;
    expect(() => request()).toThrow(
      `No se pidió box para P: el turno terminó a las 06:00. ${ENDED}`,
    );
    for (const name of ['P', 'CON', 'PEND']) {
      expect(errorCode(() => request(name))).toBe('estado_no_permite');
    }
    expect(beds.calls).toHaveLength(sent);
  });

  test('un minuto antes del fin todavía se pide', () => {
    const { send, request, advanceTo } = lateTurn();
    send(...waiting('P', LATE));
    advanceTo('2026-12-17T05:59');
    expect(request().estado).toBe('solicitando');
  });

  test('la ronda en vuelo termina y puede dar un box', async () => {
    const { send, request, end, timers, beds, board } = lateTurn();
    send(...waiting('P', LATE));
    beds.reply = () => (beds.calls.length < 3 ? 503 : 'ok');
    request();
    end();
    await timers.advance(FAILED_ROUND);
    expect(beds.keys).toHaveLength(3);
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
  });

  test('la pendiente ya no se repite, tampoco si camas vuelve o el servicio reinicia, y lo dice', async () => {
    const turn = lateTurn();
    const { send, request, end, timers, beds, board, turnId } = turn;
    send(...waiting('P', LATE));
    beds.reply = () => 503;
    request();
    await timers.advance(FAILED_ROUND);
    const current = () => alerts(board(), 'pendiente_de_box');
    expect(current()).toMatchObject([
      { vigente: true, mensaje: expect.stringContaining('la solicitud se repite sola') },
    ]);
    end();
    const message =
      'Camas no contestó la solicitud de P y ya no se repite: el turno terminó a las 06:00. Extiende el turno y la solicitud se retoma sola.';
    expect(current()).toMatchObject([{ vigente: true, mensaje: message }]);

    beds.reply = () => 'ok';
    const sent = beds.calls.length;
    await timers.advance(10 * PROBE_PAUSE);
    expect(beds.calls).toHaveLength(sent);

    const later = turn.restart();
    await later.timers.advance(10 * PROBE_PAUSE);
    expect(later.beds.keys).toEqual([]);
    const after = shortcuts(later, turnId).board();
    expect(assignmentOf(after)?.estado).toBe('pendiente_de_box');
    expect(alerts(after, 'pendiente_de_box')).toMatchObject([{ vigente: true, mensaje: message }]);
  });

  test('la que queda sin respuesta después del fin se guarda con la frase de ese momento', async () => {
    const { send, request, end, timers, beds, log } = lateTurn();
    send(...waiting('P', LATE), ...waiting('Q', LATE));
    beds.reply = ({ patientId }) => (patientId === 'P' ? 503 : 409);
    request('P');
    request('Q');
    end();
    await timers.advance(FAILED_ROUND);
    const messages = log().filter(({ tipo }) => tipo === 'asignacion');
    expect(messages.map(({ detalle }) => detalle)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('P y ya no se repite: el turno terminó a las 06:00.'),
        'Q quedó sin box confirmado: el turno terminó a las 06:00. Extiéndelo y elige el box a mano.',
      ]),
    );
  });

  test('un reintento en vuelo al terminar pide esperar la última respuesta', async () => {
    const { send, request, end, timers, beds, board } = lateTurn();
    send(...waiting('P', LATE));
    beds.reply = () => 503;
    request();
    await timers.advance(FAILED_ROUND);
    beds.reply = () => 'silent';
    await timers.advance(PROBE_PAUSE);
    end();
    expect(alerts(board(), 'pendiente_de_box')).toMatchObject([
      {
        mensaje:
          'Se pidió box para P antes del fin del turno. Espera unos segundos: falta la última respuesta de camas.',
      },
    ]);
  });

  test('si no se puede guardar el resultado, queda pendiente y no solicitando para siempre', async () => {
    const faulty = faultyStore();
    const { send, request, end, timers, beds, board } = lateTurn({ store: faulty.store });
    send(...waiting('P', LATE));
    request();
    end();
    faulty.fail('saveAttempt');
    await timers.advance(0);
    faulty.fail(null);
    expect(assignmentOf(board())?.estado).toBe('solicitando');
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board())?.estado).toBe('pendiente_de_box');
    expect(beds.keys).toHaveLength(1);
  });

  test('a quien ya pasó sin box confirmado sí se le consulta si quedó uno', async () => {
    const { send, request, end, timers, beds, board } = lateTurn();
    send(...waiting('P', LATE));
    beds.reply = () => 'lost';
    request();
    await timers.advance(0);
    send(careStart('I', '2026-12-17T05:30', 'P', 'BOX-7'));
    end();
    beds.reply = () => 'ok';
    await timers.advance(10_000);
    expect(beds.lookups).toBe(1);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
  });
});
