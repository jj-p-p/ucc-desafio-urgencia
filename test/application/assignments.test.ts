import { describe, expect, test } from 'vitest';
import type { AttemptResult } from '../../src/contract.ts';
import {
  alerts,
  arrival,
  assignmentOf,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  faultyStore,
  fullLog,
  keyFor,
  patients,
  shortcuts,
  startService,
  time,
  triage,
  waiting,
} from './support.ts';

/** Una ronda que falla con 503 tarda las dos pausas entre intentos. */
const FAILED_ROUND = 750;
const PROBE_PAUSE = 15_000;

/** Turno en pausa: la hora clínica no se mueve mientras pasa el tiempo del proceso. */
function pausedTurn(options: Parameters<typeof emptyTurn>[0] = {}) {
  const turn = emptyTurn(options);
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  return { ...turn, request: (patientId = 'P') => turn.app.requestBox(turn.turnId, patientId) };
}

describe('pedir box', () => {
  test('responde de inmediato y la ronda sigue en segundo plano', async () => {
    const { send, request, board, timers, beds } = pausedTurn();
    send(...waiting('P', '07:00'));
    expect(request()).toEqual({
      clave: '2026-12-16:P:P-llegada',
      paciente_id: 'P',
      estado: 'solicitando',
      box: null,
      rondas: 1,
      intento_actual: 1,
      intentos_totales: 1,
      ultimo_resultado: null,
      solicitada_en: '2026-12-16T07:00',
      pendiente_desde: null,
    });
    await timers.advance(0);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'asignado',
      box: 'BOX-1',
      ultimo_resultado: 'asignado',
      intento_actual: null,
    });
    // Tener box no saca de la cola.
    expect(patients(board())).toEqual(['P']);
    expect(beds.keys).toEqual([keyFor('P')]);
  });

  test('la solicitud y el intento ya están guardados cuando sale el envío', () => {
    const { send, request, beds, store, turnId } = pausedTurn();
    const saved: unknown[] = [];
    beds.reply = () => {
      saved.push(store.assignments(turnId)[0]?.state, store.attempts(turnId)[0]?.result);
      return 'ok';
    };
    send(...waiting('P', '07:00'));
    request();
    expect(saved).toEqual([{ status: 'requesting', attempt: 1, pendingSince: null }, null]);
  });

  test('si no se puede guardar, no se envía nada y la cola sigue igual', () => {
    const faulty = faultyStore();
    const { send, request, beds, board } = pausedTurn({ store: faulty.store });
    send(...waiting('P', '07:00'));
    faulty.fail('saveAssignment');
    expect(() => request()).toThrow('Disco lleno.');
    faulty.fail(null);
    expect(beds.calls).toEqual([]);
    expect(assignmentOf(board())).toBeNull();
    expect(request().estado).toBe('solicitando');
  });

  test('las solicitudes que no se pudieron guardar no ocupan lugar', () => {
    const faulty = faultyStore();
    const { send, request } = pausedTurn({ store: faulty.store });
    faulty.fail('saveAssignment');
    for (let index = 0; index < 8; index++) {
      faulty.fail(null);
      send(...waiting(`P${index}`, '07:00'));
      faulty.fail('saveAssignment');
      expect(() => request(`P${index}`)).toThrow('Disco lleno.');
    }
    faulty.fail(null);
    expect(errorCode(() => request('P0'))).toBeNull();
  });

  test('pedir dos veces devuelve la misma asignación, en curso y ya resuelta', async () => {
    const { send, request, timers, beds, app, turnId, logs } = pausedTurn();
    send(...waiting('P', '07:00'));
    expect(request().clave).toBe(request().clave);
    await timers.advance(0);
    expect(request()).toMatchObject({ estado: 'asignado', rondas: 1 });
    await timers.advance(PROBE_PAUSE);
    expect(logs).toEqual([]);
    expect(beds.keys).toHaveLength(1);
    expect(app.metrics(turnId).camas.solicitudes).toBe(1);
  });

  test('solo se pide para quien está en la cola', () => {
    const { send, request } = pausedTurn();
    expect(errorCode(() => request('NADIE'))).toBe('paciente_no_encontrado');
    send(arrival('L', '07:00'));
    expect(errorCode(() => request())).toBe('estado_no_permite');
    send(triage('T', '07:00', 3), careStart('I', '07:01'));
    expect(errorCode(() => request())).toBe('estado_no_permite');
    // Se sabe de esa persona, aunque todavía no tenga una visita.
    send(triage('T-Q', '07:02', 3, 'Q'));
    expect(errorCode(() => request('Q'))).toBe('estado_no_permite');
  });

  test('el sistema de camas reparte 8 boxes en rueda: la novena persona recibe uno ya asignado', async () => {
    const { send, request, timers, board } = pausedTurn();
    for (let index = 1; index <= 9; index++) {
      send(...waiting(`P${index}`, '07:00'));
      request(`P${index}`);
      await timers.advance(0);
    }
    expect(assignmentOf(board(), 'P8')?.box).toBe('BOX-8');
    expect(assignmentOf(board(), 'P9')?.box).toBe('BOX-1');
  });

  test('siguiente_sin_box es la primera persona a la que nadie ha pedido box', () => {
    const { send, request, board } = pausedTurn();
    send(...waiting('A', '07:00', 2), ...waiting('B', '07:00', 3));
    expect(board().siguiente_sin_box).toBe('A');
    request('A');
    expect(board().siguiente_sin_box).toBe('B');
    request('B');
    expect(board().siguiente_sin_box).toBeNull();
  });
});

describe('sistema de camas con fallas', () => {
  test('falla dos veces y luego funciona: tres llamadas con la misma clave y un box', async () => {
    const { send, request, beds, timers, board, log } = pausedTurn();
    beds.reply = () => (beds.calls.length < 3 ? 503 : 'ok');
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    expect(beds.keys).toEqual([keyFor('P'), keyFor('P'), keyFor('P')]);
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1', rondas: 1 });
    expect(
      log()
        .filter(({ tipo }) => tipo === 'intento_de_asignacion')
        .map(({ detalle }) => detalle),
    ).toEqual([
      'Ronda 1, intento 1: sistema no disponible.',
      'Ronda 1, intento 2: sistema no disponible.',
      'Ronda 1, intento 3: box asignado.',
    ]);
  });

  test('sin respuesta útil queda pendiente, con aviso de nivel 1 y en la cola', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);

    expect(beds.keys).toHaveLength(3);
    expect(patients(board())).toEqual(['P']);
    expect(board().resumen.pendientes_de_box).toBe(1);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'pendiente_de_box',
      pendiente_desde: '2026-12-16T07:00',
      ultimo_resultado: 'no_disponible',
    });
    expect(alerts(board(), 'pendiente_de_box')).toMatchObject([
      { nivel: 1, vigente: true, paciente_id: 'P' },
    ]);
  });

  test('reintenta de fondo cada 15 segundos con el mismo aviso, hasta conseguir box', async () => {
    const { send, request, beds, timers, board, advanceTo } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    const [alert] = alerts(board(), 'pendiente_de_box');
    advanceTo('07:10');

    await timers.advance(PROBE_PAUSE - 1);
    expect(beds.keys).toHaveLength(3);
    beds.reply = () => 'lost';
    await timers.advance(1);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'solicitando',
      pendiente_desde: '2026-12-16T07:00',
      rondas: 2,
    });
    expect(alerts(board(), 'pendiente_de_box')).toEqual([alert]);
    expect(board().resumen.pendientes_de_box).toBe(1);

    beds.reply = () => 'ok';
    await timers.advance(3_250);
    // La respuesta perdida ya había reservado: la misma clave devuelve el mismo box.
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
    expect(beds.boxes.size).toBe(1);
    expect(alerts(board(), 'pendiente_de_box')).toEqual([{ ...alert, vigente: false }]);
  });

  test('pedir de nuevo a mano no espera la pausa y queda anotado', async () => {
    const { send, request, beds, timers, board, log } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    beds.reply = () => 'ok';
    expect(request()).toMatchObject({ estado: 'solicitando', rondas: 2, clave: keyFor('P') });
    expect(log().filter(({ detalle }) => detalle.startsWith('Se volvió a pedir'))).toHaveLength(1);
    await timers.advance(0);
    expect(assignmentOf(board())?.estado).toBe('asignado');
  });

  test('una solicitud que siempre falla no detiene a la que viene detrás', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 500;
    send(...waiting('MALA', '07:00', 1), ...waiting('SANA', '07:00', 4));
    request('MALA');
    request('SANA');
    await timers.advance(FAILED_ROUND);
    beds.reply = ({ patientId }) => (patientId === 'MALA' ? 500 : 'ok');
    beds.calls.length = 0;

    await timers.advance(PROBE_PAUSE + FAILED_ROUND);
    expect(new Set(beds.keys)).toEqual(new Set([keyFor('MALA')]));
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board(), 'SANA')?.estado).toBe('asignado');
  });

  test('tras el primer éxito vuelve al inicio de la cola y resuelve por prioridad, no por pedido', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    const order = ['C5', 'C4', 'C3', 'C2'];
    for (const name of order) send(...waiting(name, '07:00', Number(name[1]) as 2 | 3 | 4 | 5));
    for (const name of order) request(name);
    await timers.advance(FAILED_ROUND);
    // La vuelta va en la segunda persona cuando el sistema vuelve.
    await timers.advance(PROBE_PAUSE + FAILED_ROUND);
    beds.reply = () => 'ok';
    beds.calls.length = 0;
    await timers.advance(PROBE_PAUSE);

    expect(beds.keys).toEqual([keyFor('C3'), keyFor('C2'), keyFor('C4'), keyFor('C5')]);
    expect(board().cola.every(({ asignacion }) => asignacion?.estado === 'asignado')).toBe(true);
  });

  test('quien queda por aclarar conserva su solicitud, después de los de la cola', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 5));
    request('P');
    request('Q');
    await timers.advance(FAILED_ROUND);
    send(arrival('L0', '06:10'), triage('T0', '06:10', 4), careStart('I0', '06:20'));
    expect(board().por_aclarar).toMatchObject([{ paciente_id: 'P' }]);

    beds.reply = () => 'ok';
    beds.calls.length = 0;
    await timers.advance(PROBE_PAUSE);
    expect(beds.keys).toEqual([keyFor('Q'), keyFor('P')]);
  });

  test.each([
    [2, 'pendiente_de_box'],
    [3, 'requiere_revision'],
  ])('con %i rondas de solo respuestas inválidas queda %s', async (rounds, status) => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => ({ body: { box: 'sin paciente' } });
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND + (rounds - 1) * (PROBE_PAUSE + FAILED_ROUND));
    expect(beds.keys).toHaveLength(rounds * 3);
    expect(assignmentOf(board())).toMatchObject({
      estado: status,
      rondas: rounds,
      ultimo_resultado: 'respuesta_invalida',
    });
  });

  test('una conexión cortada se reintenta y cuenta como falla, también tras un reinicio', async () => {
    const { send, request, beds, timers, app, turnId, board, restart } = pausedTurn();
    beds.reply = () => 'broken';
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'pendiente_de_box',
      ultimo_resultado: 'error_de_red',
    });
    expect(app.metrics(turnId).camas.intentos_por_resultado.error_de_red).toBe(3);
    const failing = { estado: 'con_fallas', fallas_seguidas: 3 };
    expect(board().sistema_camas).toMatchObject(failing);
    expect(restart().app.board(turnId).sistema_camas).toMatchObject(failing);
  });

  test('mientras se repite un intento se sigue viendo el último resultado', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => (beds.calls.length === 1 ? 503 : 'silent');
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(1_000);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'solicitando',
      intento_actual: 2,
      ultimo_resultado: 'no_disponible',
    });
  });

  test('el segundo plano sigue la escala de tiempo del sistema de camas', async () => {
    const { app, beds, timers } = startService();
    beds.timeScale = 0.2;
    const { turno_id } = app.createTurn({ datos: 'vacio', inicio: time('07:00') }).turno;
    beds.reply = () => 503;
    for (const event of waiting('P', '07:00')) app.receive(turno_id, event);
    app.requestBox(turno_id, 'P');
    await timers.advance(0.2 * FAILED_ROUND);
    expect(beds.keys).toHaveLength(3);
    await timers.advance(0.2 * PROBE_PAUSE - 1);
    expect(beds.keys).toHaveLength(3);
    beds.reply = () => 'lost';
    await timers.advance(1);
    expect(beds.keys).toHaveLength(4);
    app.receive(turno_id, careStart('I', '07:01', 'P', 'BOX-7'));
    await timers.advance(0.2 * 10_000 - 1);
    expect(beds.lookups).toBe(0);
    await timers.advance(1);
    expect(beds.lookups).toBe(1);
  });

  test('una sola respuesta de otro tipo evita la revisión', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => (beds.calls.length === 5 ? 503 : { body: null });
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND + 2 * (PROBE_PAUSE + FAILED_ROUND));
    expect(assignmentOf(board())).toMatchObject({ estado: 'pendiente_de_box', rondas: 3 });
  });

  test('un rechazo definitivo pide revisión, no se repite solo y se puede retomar a mano', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 409;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(10 * PROBE_PAUSE);
    expect(beds.keys).toHaveLength(1);
    expect(assignmentOf(board())?.estado).toBe('requiere_revision');
    expect(alerts(board(), 'requiere_revision')).toMatchObject([{ nivel: 1, vigente: true }]);
    expect(board().sistema_camas.estado).toBe('disponible');

    beds.reply = () => 'ok';
    expect(request().clave).toBe(keyFor('P'));
    await timers.advance(0);
    expect(assignmentOf(board())?.estado).toBe('asignado');
    expect(alerts(board(), 'requiere_revision')).toMatchObject([{ vigente: false }]);
  });

  test('la caída general se avisa a las 15 fallas seguidas y se cierra con el primer éxito', async () => {
    const { send, request, beds, timers, board, log } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND + 3 * (PROBE_PAUSE + FAILED_ROUND));
    expect(board().sistema_camas).toEqual({
      estado: 'con_fallas',
      fallas_seguidas: 12,
      ultimo_exito_en: null,
      ultimo_box_a_las: null,
      desde: null,
    });
    expect(alerts(board(), 'sistema_camas_caido')).toEqual([]);
    await timers.advance(PROBE_PAUSE + FAILED_ROUND);
    expect(board().sistema_camas).toMatchObject({
      estado: 'caido',
      fallas_seguidas: 15,
      ultimo_box_a_las: null,
      desde: time('07:00'),
    });
    expect(alerts(board(), 'sistema_camas_caido')).toMatchObject([
      { nivel: 1, vigente: true, mensaje: expect.stringContaining('15 fallas seguidas') },
    ]);

    await timers.advance(PROBE_PAUSE + FAILED_ROUND);
    expect(alerts(board(), 'sistema_camas_caido')).toHaveLength(1);
    beds.reply = () => 'ok';
    await timers.advance(PROBE_PAUSE);
    expect(board().sistema_camas).toMatchObject({ estado: 'disponible', fallas_seguidas: 0 });
    expect(board().sistema_camas.ultimo_exito_en).not.toBeNull();
    expect(alerts(board(), 'sistema_camas_caido')).toMatchObject([{ vigente: false }]);
    expect(log().at(-2)?.detalle).toBe('El sistema de camas volvió a responder.');
    expect(
      log()
        .filter(({ tipo, paciente_id }) => tipo === 'asignacion' && paciente_id === null)
        .map(({ estado_anterior, estado_nuevo }) => [estado_anterior, estado_nuevo]),
    ).toEqual([
      ['disponible', 'caido'],
      ['caido', 'disponible'],
    ]);
  });

  test('la caída general sigue vigente aunque después haya otros avisos', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(5 * (PROBE_PAUSE + FAILED_ROUND));
    send(triage('T', '07:00', 4, 'X'));
    expect(alerts(board(), 'evento_rechazado')).toHaveLength(1);
    expect(alerts(board(), 'sistema_camas_caido')).toMatchObject([{ vigente: true }]);
  });

  test('un aviso resuelto no revive por la solicitud de otra persona ni por un pedido nuevo', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    const isCurrent = (type: 'pendiente_de_box' | 'requiere_revision', patientId: string) =>
      alerts(board(), type)
        .filter(({ paciente_id }) => paciente_id === patientId)
        .map(({ vigente }) => vigente);
    beds.reply = ({ patientId }) => (patientId === 'R' ? 409 : 503);
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 3), ...waiting('R', '07:00', 5));
    for (const name of ['P', 'Q', 'R']) request(name);
    await timers.advance(FAILED_ROUND);
    expect(isCurrent('requiere_revision', 'R')).toEqual([true]);

    // P consigue box y la ronda de fondo de Q queda sin respuesta.
    beds.reply = ({ patientId }) => (patientId === 'P' ? 'ok' : 'silent');
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board(), 'Q')?.estado).toBe('solicitando');
    expect(isCurrent('pendiente_de_box', 'P')).toEqual([false]);
    expect(isCurrent('pendiente_de_box', 'Q')).toEqual([true]);

    request('R');
    expect(assignmentOf(board(), 'R')?.estado).toBe('solicitando');
    expect(isCurrent('requiere_revision', 'R')).toEqual([false]);
  });

  test('con el tope de rondas ocupado, el segundo plano espera su lugar', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00', 2));
    request();
    await timers.advance(FAILED_ROUND + 10_000);
    beds.reply = ({ patientId }) => (patientId === 'P' ? 'ok' : 'silent');
    for (let index = 0; index < 8; index++) {
      send(...waiting(`Q${index}`, '07:00', 5));
      request(`Q${index}`);
    }
    await timers.advance(5_000);
    expect(beds.keys.filter((key) => key === keyFor('P'))).toHaveLength(3);
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board())?.estado).toBe('asignado');
  });

  test('cada aviso pierde vigencia por separado, y si se repite vale el último', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    request('P');
    request('Q');
    await timers.advance(FAILED_ROUND);
    beds.reply = ({ patientId }) => (patientId === 'P' ? 409 : 503);
    request('P');
    await timers.advance(0);
    const pending = () =>
      alerts(board(), 'pendiente_de_box').map(({ paciente_id, vigente }) => [paciente_id, vigente]);
    expect(pending()).toEqual([
      ['Q', true],
      ['P', false],
    ]);
    beds.reply = () => 503;
    request('P');
    await timers.advance(FAILED_ROUND);
    expect(pending()).toEqual([
      ['P', true],
      ['Q', true],
      ['P', false],
    ]);
  });

  test('una segunda caída general es otro aviso', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    for (const name of ['P', 'Q']) {
      beds.reply = () => 503;
      request(name);
      await timers.advance(5 * (PROBE_PAUSE + FAILED_ROUND));
      expect(board().sistema_camas.estado).toBe('caido');
      if (name === 'Q') break;
      beds.reply = () => 'ok';
      await timers.advance(PROBE_PAUSE);
    }
    expect(alerts(board(), 'sistema_camas_caido').map(({ vigente }) => vigente)).toEqual([
      true,
      false,
    ]);
  });

  test('si no se puede guardar el resultado, la solicitud se retoma con la misma clave', async () => {
    const faulty = faultyStore();
    const { send, request, beds, timers, board, logs } = pausedTurn({ store: faulty.store });
    send(...waiting('P', '07:00'));
    request();
    faulty.fail('saveAttempt');
    await timers.advance(0);
    faulty.fail(null);
    expect(assignmentOf(board())?.estado).toBe('solicitando');
    expect(logs.length).toBeGreaterThan(0);

    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
    expect(new Set(beds.keys)).toEqual(new Set([keyFor('P')]));
  });

  test('un reintento de fondo que no se puede guardar no se envía y vuelve a probar', async () => {
    const faulty = faultyStore();
    const { send, request, beds, timers, board } = pausedTurn({ store: faulty.store });
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    beds.reply = () => 'ok';
    faulty.fail('saveAssignment');
    await timers.advance(PROBE_PAUSE);
    expect(beds.keys).toHaveLength(3);
    faulty.fail(null);
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board())?.estado).toBe('asignado');
  });
});

describe('empieza la atención', () => {
  test('en el box asignado cierra la solicitud; en otro, avisa que quedó uno sin uso', async () => {
    const { send, request, timers, board, app, turnId } = pausedTurn();
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    request('P');
    await timers.advance(0);
    request('Q');
    await timers.advance(0);
    send(careStart('IP', '07:05', 'P', 'BOX-1'), careStart('IQ', '07:05', 'Q', 'BOX-7'));

    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([
      { estado: 'cerrada', box: 'BOX-1' },
    ]);
    expect(app.patient(turnId, 'Q').asignaciones).toMatchObject([
      { estado: 'box_sin_uso', box: 'BOX-2' },
    ]);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([
      {
        nivel: 2,
        vigente: true,
        mensaje:
          'BOX-2 sigue a nombre de Q en camas, pero Q pasó a BOX-7. Nadie figura ahí. Ve a verlo y márcalo como revisado.',
      },
    ]);
  });

  test('si en el box sin uso figura alguien, lo nombra y no pide marcarlo', async () => {
    const { send, request, timers, board } = pausedTurn();
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(0);
    send(careStart('I', '07:05', 'P', 'BOX-7'));
    const message = () => alerts(board(), 'box_sin_uso')[0]?.mensaje;
    const fact = 'BOX-1 sigue a nombre de P en camas, pero P pasó a BOX-7.';
    send(...waiting('U', '07:05', 1), careStart('IU', '07:06', 'U', 'box-1'));
    expect(message()).toBe(`${fact} Ahí figura U en atención: no pases a nadie más sin revisar.`);
    send(...waiting('V', '07:05', 1), careStart('IV', '07:07', 'V', 'BOX-1'));
    expect(message()).toBe(
      `${fact} Ahí figuran U y 1 más en atención: no pases a nadie más sin revisar.`,
    );
    send(discharge('AU', '07:10', 'U'), discharge('AV', '07:10', 'V'));
    expect(message()).toBe(`${fact} Nadie figura ahí. Ve a verlo y márcalo como revisado.`);
  });

  test('el box asignado es el mismo aunque el inicio lo escriba en minúsculas', async () => {
    const { send, request, timers, board, app, turnId } = pausedTurn();
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(0);
    send(careStart('I', '07:05', 'P', 'box-1'));
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([
      { estado: 'cerrada', box: 'BOX-1' },
    ]);
    expect(alerts(board(), 'box_sin_uso')).toEqual([]);
  });

  test('un aviso guardado con otra frase sigue vigente y se lee con la de ahora', async () => {
    const service = pausedTurn();
    const { send, request, timers, store, turnId } = service;
    // Lo que habría escrito una versión anterior del servicio.
    const rewritten = new Proxy(store, {
      get(target, property: keyof typeof store) {
        if (property !== 'log') return target[property];
        return (...args: Parameters<typeof store.log>) =>
          target.log(...args).map((entry) => ({
            ...entry,
            detail: entry.detail
              .replace(
                /^BOX-1 sigue a nombre.*$/,
                'BOX-1 quedó reservado para P. Libéralo en el sistema de camas.',
              )
              .replace(/^(Camas no contestó|Sin respuesta).*$/, 'Q espera la respuesta de camas.'),
          }));
      },
    });
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    request();
    await timers.advance(0);
    send(careStart('I', '07:05', 'P', 'BOX-7'));
    service.beds.reply = () => 503;
    request('Q');
    await timers.advance(FAILED_ROUND);
    const board = startService({ store: rewritten }).app.board(turnId);
    expect(alerts(board, 'pendiente_de_box')).toMatchObject([{ vigente: true }]);
    expect(alerts(board, 'box_sin_uso')).toMatchObject([
      { vigente: true, mensaje: expect.stringMatching(/^BOX-1 sigue a nombre de P en camas/) },
    ]);
  });

  test('si empieza en el mismo minuto de la llegada también cierra la solicitud', async () => {
    const { send, request, timers, app, turnId } = pausedTurn();
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(0);
    send(careStart('I', '07:00', 'P', 'BOX-1'));
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([{ estado: 'cerrada' }]);
  });

  test('con dos boxes sin uso de la misma persona, liberar uno mantiene el aviso del otro', async () => {
    const { send, request, timers, board, app, turnId } = pausedTurn();
    send(...waiting('P', '07:00'));
    const { clave } = request();
    await timers.advance(0);
    send(careStart('I', '07:05', 'P', 'BOX-7'), discharge('A', '07:10'));
    send(arrival('L2', '08:00'), triage('T2', '08:00', 3));
    request();
    await timers.advance(0);
    send(careStart('I2', '08:05', 'P', 'BOX-8'));
    const current = () => alerts(board(), 'box_sin_uso').map(({ vigente }) => vigente);
    expect(current()).toEqual([true, true]);
    app.confirmRelease(turnId, clave);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([
      { vigente: true, mensaje: expect.stringContaining('BOX-2') },
      { vigente: false, mensaje: expect.stringContaining('BOX-1') },
    ]);
  });

  test('liberar a mano cierra la solicitud una sola vez', async () => {
    const { send, request, timers, board, app, turnId, log } = pausedTurn();
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(0);
    const release = (key = keyFor('P')) => app.confirmRelease(turnId, key);
    expect(errorCode(() => release())).toBe('estado_no_permite');
    expect(errorCode(() => release('otra'))).toBe('no_encontrado');
    send(careStart('I', '07:05', 'P', 'BOX-7'));

    expect(release()).toMatchObject({ estado: 'cerrada', box: 'BOX-1' });
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: false }]);
    expect(log().at(-1)?.detalle).toBe(
      'Solicitud de P cerrada: pasó a BOX-7. BOX-1 se marcó como revisado.',
    );
    const { version } = board();
    expect(errorCode(() => release())).toBe('estado_no_permite');
    expect(board().version).toBe(version);
  });

  test('con la solicitud en curso no se envía más, y 10 segundos después se detecta el box sin uso', async () => {
    const { send, request, beds, timers, board, app, turnId } = pausedTurn();
    beds.reply = () => 'lost';
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(1_000);
    send(careStart('I', '07:01', 'P', 'BOX-7'));
    expect(board().cola).toEqual([]);
    const [assignment] = app.patient(turnId, 'P').asignaciones;
    expect(assignment).toMatchObject({ estado: 'reemplazada', ultimo_resultado: 'interrumpido' });

    beds.reply = () => 'ok';
    await timers.advance(8_999);
    expect([beds.keys.length, beds.lookups]).toEqual([1, 0]);
    await timers.advance(1);
    expect([beds.keys.length, beds.lookups]).toEqual([1, 1]);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
  });

  test('la ronda en curso se corta de inmediato y libera su lugar', async () => {
    const { send, request, beds, timers, logs } = pausedTurn();
    beds.reply = () => 'silent';
    const people = Array.from({ length: 9 }, (_, index) => `P${index}`);
    for (const name of people) send(...waiting(name, '07:00'));
    for (const name of people.slice(0, 8)) request(name);
    send(careStart('I', '07:01', 'P0'));
    await timers.advance(0);
    expect(errorCode(() => request('P8'))).toBeNull();
    await timers.advance(3_250);
    expect(beds.keys.filter((key) => key === keyFor('P0'))).toHaveLength(1);
    expect(logs).toEqual([]);
  });

  test('si se corta la ronda de fondo, las demás solicitudes siguen', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 5));
    request('P');
    request('Q');
    await timers.advance(FAILED_ROUND);
    beds.reply = () => 'silent';
    await timers.advance(PROBE_PAUSE);
    send(careStart('I', '07:01', 'P'));
    beds.reply = () => 'ok';
    await timers.advance(PROBE_PAUSE);
    expect(assignmentOf(board(), 'Q')?.estado).toBe('asignado');
  });

  test('si se corta una ronda de fondo, también se consulta a los 10 segundos', async () => {
    const { send, request, beds, timers } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    beds.reply = () => 'silent';
    await timers.advance(PROBE_PAUSE);
    send(careStart('I', '07:01', 'P', 'BOX-7'));
    await timers.advance(9_999);
    expect(beds.lookups).toBe(0);
    await timers.advance(1);
    expect(beds.lookups).toBe(1);
  });

  test('la ronda de otra persona no adelanta ni posterga la consulta', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    request('P');
    await timers.advance(FAILED_ROUND + PROBE_PAUSE - 1_000);
    beds.reply = ({ patientId }) => (patientId === 'Q' ? 'lost' : 'ok');
    request('Q');
    send(careStart('I', '07:01', 'Q', 'BOX-7'));
    // Un segundo después, P consigue su box de fondo. Consultar ya sería demasiado pronto para Q.
    await timers.advance(9_999);
    expect(assignmentOf(board(), 'P')?.estado).toBe('asignado');
    expect(beds.lookups).toBe(0);
    await timers.advance(1);
    expect(beds.lookups).toBe(1);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ paciente_id: 'Q', vigente: true }]);
  });

  test('si no quedó nada reservado, se cierra sin aviso', async () => {
    const { send, request, beds, timers, board, app, turnId } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(FAILED_ROUND);
    send(careStart('I', '07:01', 'P', 'BOX-7'));
    expect(alerts(board(), 'pendiente_de_box')).toMatchObject([{ vigente: false }]);
    beds.reply = () => 'ok';
    await timers.advance(PROBE_PAUSE);
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([{ estado: 'cerrada', box: null }]);
    expect(alerts(board(), 'box_sin_uso')).toEqual([]);
  });

  test('durante una caída se consulta hasta tener respuesta', async () => {
    const { send, request, beds, timers, board } = pausedTurn();
    beds.reply = () => 'lost';
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(1_000);
    beds.reply = () => 503;
    send(careStart('I', '07:01', 'P', 'BOX-7'));
    await timers.advance(9_000 + 20 * PROBE_PAUSE);
    expect(beds.lookups).toBe(21);
    expect(board().sistema_camas.estado).toBe('caido');
    expect(alerts(board(), 'box_sin_uso')).toEqual([]);

    beds.reply = () => 'ok';
    await timers.advance(PROBE_PAUSE);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
    // La consulta también sirve para saber que el sistema volvió.
    expect(board().sistema_camas.estado).toBe('disponible');
    await timers.advance(10 * PROBE_PAUSE);
    expect(beds.lookups).toBe(22);
  });

  test('si la consulta responde, las pendientes se prueban enseguida', async () => {
    const { send, request, beds, timers } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 3));
    request('P');
    request('Q');
    await timers.advance(FAILED_ROUND);
    send(careStart('I', '07:01', 'P'));
    await timers.advance(PROBE_PAUSE + FAILED_ROUND);
    beds.reply = ({ key }) => (key === null ? 'ok' : 503);
    beds.calls.length = 0;
    await timers.advance(PROBE_PAUSE);
    expect(beds.calls.map(({ key }) => key)).toEqual([null, keyFor('Q')]);
  });

  test('si no se puede guardar lo consultado, se consulta otra vez', async () => {
    const faulty = faultyStore();
    const { send, request, beds, timers, board } = pausedTurn({ store: faulty.store });
    beds.reply = () => 'lost';
    send(...waiting('P', '07:00'));
    request();
    await timers.advance(1_000);
    send(careStart('I', '07:01', 'P', 'BOX-7'));
    beds.reply = () => 'ok';
    faulty.fail('saveAssignment');
    await timers.advance(9_000);
    expect(beds.lookups).toBe(1);
    expect(alerts(board(), 'box_sin_uso')).toEqual([]);
    faulty.fail(null);
    await timers.advance(PROBE_PAUSE);
    expect(beds.lookups).toBe(2);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
  });

  test('las consultas van al final de cada vuelta', async () => {
    const { send, request, beds, timers } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 3));
    request('P');
    request('Q');
    await timers.advance(FAILED_ROUND);
    send(careStart('I', '07:01', 'P'));
    beds.calls.length = 0;
    await timers.advance(3 * (PROBE_PAUSE + FAILED_ROUND));
    expect(beds.calls.map(({ key }) => key)).toEqual([
      ...Array(3).fill(keyFor('Q')),
      null,
      ...Array(3).fill(keyFor('Q')),
    ]);
  });

  test('si falta el cierre anterior, su inicio de atención se rechaza, pero igual cierra la solicitud', async () => {
    const { send, request, beds, timers, app, turnId } = pausedTurn();
    beds.reply = () => 503;
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(FAILED_ROUND);
    send(arrival('L0', '07:00'), triage('T0', '07:00', 4), careStart('I0', '07:30'));
    expect(send(careStart('I', '10:40'))).toMatchObject([{ resultado: 'rechazado' }]);
    beds.reply = () => 'ok';
    beds.calls.length = 0;
    await timers.advance(4 * PROBE_PAUSE);
    expect(beds.keys).toEqual([]);
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([{ estado: 'cerrada', box: null }]);
  });

  test('un inicio rechazado anterior al triage no cierra la solicitud de quien se clasificó después', async () => {
    const { send, request, timers, board } = pausedTurn();
    send(arrival('L', '10:00'), careStart('I', '10:02'), triage('T', '10:05', 2));
    request();
    await timers.advance(0);
    send(triage('T0', '07:00', 4), careStart('I0', '07:30'), arrival('L0', '07:00'));
    expect(board().por_aclarar).toMatchObject([{ paciente_id: 'P', causa: 'falta_cierre' }]);
    // Una hora imposible tampoco dice nada.
    send(careStart('IX', '2027-12-16T10:30'));
    send(discharge('A0', '09:00'));
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1' });
  });

  test('si un evento atrasado deshace el inicio, se retoma la misma solicitud y su box', async () => {
    const { send, request, timers, beds, board } = pausedTurn();
    // La hora del inicio está mal: se rechaza y la persona sigue en la cola.
    send(arrival('L', '10:00'), careStart('I', '10:02', 'P', 'BOX-7'), triage('T', '10:05', 2));
    const { clave } = request();
    await timers.advance(0);
    // Con la visita anterior a medias, ese inicio vale por un momento.
    send(arrival('L0', '07:00'), triage('T0', '07:00', 4));
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: true }]);
    // Aunque además se conozca una llegada anterior de la misma espera.
    send(careStart('I0', '07:30'), discharge('A0', '09:00'), arrival('L1', '09:55'));

    expect(patients(board())).toEqual(['P']);
    expect(request().clave).toBe(clave);
    await timers.advance(0);
    expect(assignmentOf(board())).toMatchObject({ clave, estado: 'asignado', box: 'BOX-1' });
    expect(beds.boxes.size).toBe(1);
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ vigente: false }]);
  });

  test('un inicio con hora futura no deja registros adelantados al reloj', async () => {
    const { send, request, timers, app, turnId, log } = pausedTurn();
    send(...waiting('P', '10:00', 2), ...waiting('Q', '10:00', 2));
    request('P');
    request('Q');
    await timers.advance(0);
    for (const name of ['P', 'Q']) {
      send(
        arrival(`L0-${name}`, '07:00', name),
        triage(`T0-${name}`, '07:00', 4, name),
        careStart(`I0-${name}`, '07:30', name),
      );
    }
    // El de P se rechaza y solo dice que ya la atienden; el de Q se acepta al llegar su triage.
    send(careStart('IP', '14:00', 'P', 'BOX-7'), discharge('AP', '09:00', 'P'));
    send(discharge('AQ', '14:10', 'Q'), arrival('LQ', '14:20', 'Q'));
    send(careStart('IQ', '14:40', 'Q', 'BOX-7'), triage('TQ', '14:30', 2, 'Q'));
    for (const name of ['P', 'Q']) {
      expect(app.patient(turnId, name).asignaciones).toMatchObject([{ estado: 'box_sin_uso' }]);
    }
    const early = log().filter(({ tipo, hora, registrada_a_las }) => {
      return tipo !== 'evento_rechazado' && hora > registrada_a_las;
    });
    expect(early).toEqual([]);
  });

  test('el inicio de una visita anterior no cierra la solicitud', async () => {
    const { send, request, timers, app, turnId } = pausedTurn();
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(0);
    send(arrival('L0', '07:00'), triage('T0', '07:00', 4), careStart('I0', '07:30', 'P', 'BOX-5'));
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([
      { estado: 'asignado', box: 'BOX-1' },
    ]);
  });
});

describe('una sola clave por espera', () => {
  test('la visita anterior atrasada renumera los episodios, pero no cambia la clave ni el box', async () => {
    const { send, request, timers, beds, board, app, turnId } = pausedTurn();
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(0);
    send(
      arrival('L0', '07:00'),
      triage('T0', '07:00', 4),
      careStart('I0', '07:30'),
      discharge('A0', '09:00'),
    );
    expect(app.patient(turnId, 'P').episodios.map(({ episodio }) => episodio)).toEqual([1, 2]);
    expect(assignmentOf(board())?.box).toBe('BOX-1');
    expect(request()).toMatchObject({ clave: keyFor('P'), estado: 'asignado' });
    expect(beds.keys).toHaveLength(1);
  });

  test('una llegada anterior de la misma espera tampoco la cambia', async () => {
    const { send, request, timers, beds, board } = pausedTurn();
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(0);
    expect(send(arrival('L0', '09:50'))).toMatchObject([{ invalidados: ['P-llegada'] }]);
    expect(assignmentOf(board())?.box).toBe('BOX-1');
    expect(request().clave).toBe(keyFor('P'));
    expect(beds.keys).toHaveLength(1);
  });

  test('quien estaba por aclarar y recibe la llegada que faltaba conserva su clave y su box', async () => {
    const { send, request, timers, beds, board } = pausedTurn();
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(0);
    send(
      arrival('L0', '07:00'),
      triage('T0', '07:00', 4),
      careStart('I0', '07:30'),
      discharge('A0', '10:30'),
    );
    expect(board().por_aclarar).toMatchObject([{ paciente_id: 'P', causa: 'falta_llegada' }]);
    send(arrival('L2', '10:31'), triage('T2', '10:31', 2));
    expect(assignmentOf(board())).toMatchObject({ clave: keyFor('P'), box: 'BOX-1' });
    expect(board().siguiente_sin_box).toBeNull();
    expect(request().clave).toBe(keyFor('P'));
    await timers.advance(0);
    expect(beds.boxes.size).toBe(1);

    send(careStart('I2', '10:40', 'P', 'BOX-7'));
    expect(alerts(board(), 'box_sin_uso')).toMatchObject([{ paciente_id: 'P', vigente: true }]);
  });

  test('quien vuelve después de una atención rechazada usa otra clave', async () => {
    const { send, request, timers } = pausedTurn();
    send(...waiting('P', '10:00', 2));
    request();
    await timers.advance(0);
    send(arrival('L0', '07:00'), triage('T0', '07:00', 4), careStart('I0', '07:30'));
    send(careStart('I', '10:30'), discharge('A0', '10:40'));
    send(arrival('L2', '11:00'), triage('T2', '11:00', 3));
    expect(request().clave).toBe('2026-12-16:P:L2');
  });

  test('quien vuelve tras el alta usa otra clave', async () => {
    const { send, request, timers, beds } = pausedTurn();
    send(...waiting('P', '07:00'), careStart('I', '07:10'), discharge('A', '08:00'));
    send(arrival('L2', '09:00'), triage('T2', '09:00', 3));
    expect(request().clave).toBe('2026-12-16:P:L2');
    await timers.advance(0);
    expect(beds.keys).toEqual(['2026-12-16:P:L2']);
  });
});

describe('reinicio', () => {
  test('cortado después de guardar y antes de la respuesta: misma clave y un solo box', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 'lost';
    before.send(...waiting('P', '07:00'));
    before.request();
    await before.timers.advance(1_000);
    before.beds.reply = () => 'ok';

    const after = before.restart(5_000);
    const { board, log } = shortcuts(after, before.turnId);
    expect(assignmentOf(board())).toMatchObject({
      estado: 'pendiente_de_box',
      ultimo_resultado: 'interrumpido',
      pendiente_desde: '2026-12-16T07:00',
    });
    await after.timers.advance(0);
    expect(assignmentOf(board())).toMatchObject({ estado: 'asignado', box: 'BOX-1', rondas: 2 });
    expect(after.beds.keys).toEqual([keyFor('P')]);
    expect(after.beds.boxes.size).toBe(1);
    expect(log().map(({ detalle }) => detalle)).toContain('Ronda 1, intento 1: interrumpido.');
  });

  test('las reemplazadas vuelven a consultarse', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 'lost';
    before.send(...waiting('P', '07:00'));
    before.request();
    await before.timers.advance(1_000);
    before.send(careStart('I', '07:01', 'P', 'BOX-7'));
    before.beds.reply = () => 'ok';
    const after = before.restart();
    await after.timers.advance(8_999);
    expect(after.beds.lookups).toBe(0);
    await after.timers.advance(1);
    expect(alerts(after.app.board(before.turnId), 'box_sin_uso')).toHaveLength(1);
    expect(after.beds.keys).toEqual([]);
  });

  test('cada consulta pendiente conserva su propio plazo', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 'lost';
    before.send(...waiting('A', '07:00'), ...waiting('B', '07:00'));
    before.request('A');
    await before.timers.advance(6_000);
    before.request('B');
    before.send(careStart('IA', '07:01', 'A'), careStart('IB', '07:01', 'B'));
    const { beds, timers } = before.restart();
    beds.reply = () => 'ok';
    await timers.advance(9_999);
    expect(beds.lookups).toBe(1);
    await timers.advance(1);
    expect(beds.lookups).toBe(2);
  });

  test('la caída simulada sigue antes de retomar solicitudes, y la general sigue avisada', async () => {
    const before = pausedTurn();
    before.app.controlSimulator(before.turnId, { caido: true });
    before.send(...waiting('P', '07:00'));
    before.request();
    await before.timers.advance(FAILED_ROUND + 4 * (PROBE_PAUSE + FAILED_ROUND));
    const [alert] = alerts(before.board(), 'sistema_camas_caido');

    const after = before.restart();
    await after.timers.advance(FAILED_ROUND);
    expect(after.beds.boxes.size).toBe(0);
    const board = after.app.board(before.turnId);
    expect(board.simulador.caido).toBe(true);
    expect(board.sistema_camas).toMatchObject({ estado: 'caido', fallas_seguidas: 18 });
    expect(alerts(board, 'sistema_camas_caido')).toEqual([alert]);
  });

  test('una caída que se supo por consultas, que no se guardan, sigue avisada', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 'lost';
    before.send(...waiting('P', '07:00'));
    before.request();
    before.send(careStart('I', '07:01', 'P', 'BOX-7'));
    before.beds.reply = () => 503;
    await before.timers.advance(20 * PROBE_PAUSE);
    expect(before.board().sistema_camas.estado).toBe('caido');
    const after = before.restart().app.board(before.turnId);
    expect(after.sistema_camas.estado).toBe('caido');
    expect(alerts(after, 'sistema_camas_caido')).toMatchObject([{ vigente: true }]);
  });

  test('las fallas anteriores al último éxito no cuentan, aunque sean de otra solicitud', async () => {
    const before = pausedTurn();
    before.send(...waiting('A', '07:00'), ...waiting('B', '07:00'));
    // A pide primero, pero su éxito es posterior a las fallas de B.
    before.beds.reply = () => 409;
    before.request('A');
    await before.timers.advance(1);
    before.beds.reply = () => 503;
    before.request('B');
    await before.timers.advance(FAILED_ROUND);
    before.beds.reply = () => 'ok';
    before.request('A');
    await before.timers.advance(0);
    const { sistema_camas } = before.board();
    expect(sistema_camas).toMatchObject({ estado: 'disponible', fallas_seguidas: 0 });
    expect(before.restart().app.board(before.turnId).sistema_camas.fallas_seguidas).toBe(0);
  });

  test('dice a qué hora del turno confirmó el último box, y cuándo cayó o volvió', async () => {
    const turn = pausedTurn();
    const { send, request, beds, timers, advanceTo, passTo, undo } = turn;
    const bedSystem = () => turn.board().sistema_camas;
    const both = () => {
      expect(turn.restart().app.board(turn.turnId).sistema_camas).toMatchObject({
        ultimo_box_a_las: bedSystem().ultimo_box_a_las,
        desde: bedSystem().desde,
      });
      return [bedSystem().ultimo_box_a_las, bedSystem().desde];
    };
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    advanceTo('08:00');
    request('P');
    await timers.advance(0);
    expect(both()).toEqual([time('08:00'), null]);

    advanceTo('08:30');
    beds.reply = () => 503;
    request('Q');
    await timers.advance(4 * (PROBE_PAUSE + FAILED_ROUND) + FAILED_ROUND);
    expect(both()).toEqual([time('08:00'), time('08:30')]);

    advanceTo('08:45');
    beds.reply = () => 'ok';
    await timers.advance(PROBE_PAUSE);
    expect(both()).toEqual([time('08:45'), time('08:45')]);

    // Al anular el paso vuelve a tener su box, pero nadie lo confirmó de nuevo.
    passTo('BOX-7');
    advanceTo('09:00');
    undo(turn.app.patient(turn.turnId, 'P').evento_anulable);
    expect(assignmentOf(turn.board())?.estado).toBe('asignado');
    expect(both()).toEqual([time('08:45'), time('08:45')]);
  });

  test('conserva la cuenta de fallas seguidas, de cualquier tipo, desde el último éxito', async () => {
    const before = pausedTurn();
    before.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'), ...waiting('R', '07:00'));
    before.beds.reply = () => 503;
    before.request('R');
    await before.timers.advance(FAILED_ROUND);
    before.beds.reply = () => 'ok';
    await before.timers.advance(PROBE_PAUSE);
    before.beds.reply = () => 409;
    before.request('Q');
    await before.timers.advance(1_000);
    const { ultimo_exito_en, ultimo_box_a_las, desde } = before.board().sistema_camas;
    const replies = ['lost', { body: null }, 503] as const;
    const { length: start } = before.beds.calls;
    before.beds.reply = () => replies[before.beds.calls.length - start - 1] ?? 503;
    before.request('P');
    await before.timers.advance(3_000 + FAILED_ROUND);
    const expected = {
      estado: 'con_fallas',
      fallas_seguidas: 3,
      ultimo_exito_en,
      ultimo_box_a_las,
      desde,
    };
    expect(before.board().sistema_camas).toEqual(expected);
    expect(before.restart().app.board(before.turnId).sistema_camas).toEqual(expected);
  });

  test('cuenta las fallas según cuándo terminó cada intento', async () => {
    const before = pausedTurn();
    before.beds.reply = ({ patientId }) => (patientId === 'P' ? 'lost' : 'ok');
    before.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    before.request('P');
    await before.timers.advance(1_000);
    before.request('Q');
    await before.timers.advance(2_000);
    const expected = before.board().sistema_camas;
    expect(expected).toMatchObject({ estado: 'con_fallas', fallas_seguidas: 1 });
    expect(before.restart().app.board(before.turnId).sistema_camas).toEqual(expected);
  });

  test('no da por caído un sistema que respondió una consulta, y si después cae, avisa', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 503;
    before.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    before.request('P');
    await before.timers.advance(FAILED_ROUND + 2 * (PROBE_PAUSE + FAILED_ROUND));
    // La consulta por P responde y pone la cuenta en cero, pero no se guarda como intento.
    before.send(careStart('I', '07:01', 'P'));
    before.beds.reply = () => 'ok';
    await before.timers.advance(PROBE_PAUSE);
    before.beds.reply = () => 503;
    before.request('Q');
    await before.timers.advance(FAILED_ROUND + 2 * (PROBE_PAUSE + FAILED_ROUND));
    expect(before.board().sistema_camas).toMatchObject({ fallas_seguidas: 9 });

    const after = before.restart();
    expect(after.app.board(before.turnId).sistema_camas.estado).toBe('con_fallas');
    await after.timers.advance(2 * (PROBE_PAUSE + FAILED_ROUND));
    const board = after.app.board(before.turnId);
    expect(board.sistema_camas.estado).toBe('caido');
    expect(alerts(board, 'sistema_camas_caido')).toMatchObject([{ vigente: true }]);
  });

  test('tras volver el sistema solo cuenta las fallas nuevas', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 503;
    before.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    before.request('P');
    await before.timers.advance(FAILED_ROUND + 4 * (PROBE_PAUSE + FAILED_ROUND));
    before.send(careStart('I', '07:01', 'P'));
    before.beds.reply = () => 'ok';
    // El éxito es una consulta, que no se guarda como intento.
    await before.timers.advance(PROBE_PAUSE);
    expect(before.beds.lookups).toBe(1);
    before.beds.reply = () => 503;
    await before.timers.advance(1);
    before.request('Q');
    await before.timers.advance(FAILED_ROUND);
    const expected = before.board().sistema_camas;
    expect(expected).toMatchObject({ estado: 'con_fallas', fallas_seguidas: 3 });
    expect(before.restart().app.board(before.turnId).sistema_camas).toEqual(expected);
  });

  test('no revive una caída que ya había terminado', async () => {
    const before = pausedTurn();
    before.beds.reply = () => 'lost';
    before.send(...waiting('P', '07:00'));
    before.request();
    await before.timers.advance(1_000);
    before.beds.reply = () => 503;
    before.send(careStart('I', '07:01', 'P', 'BOX-7'));
    await before.timers.advance(9_000 + 20 * PROBE_PAUSE);
    before.beds.reply = () => 'ok';
    await before.timers.advance(PROBE_PAUSE);
    const board = before.restart().app.board(before.turnId);
    expect(board.sistema_camas).toMatchObject({ estado: 'disponible', fallas_seguidas: 0 });
    expect(alerts(board, 'sistema_camas_caido')).toMatchObject([{ vigente: false }]);
  });
});

test('dos horas sin sistema de camas: nadie se pierde y después se resuelve por prioridad', async () => {
  const { app, turnId, send, timers, beds, board } = emptyTurn();
  const people = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
  const categories = { A: 5, B: 4, C: 3, D: 3, E: 2, F: 1 } as const;
  app.controlSimulator(turnId, { caido: true });
  for (const name of people) send(...waiting(name, '06:00', categories[name]));
  for (const name of people) app.requestBox(turnId, name);

  await timers.advance(7_200_000);
  const down = board();
  expect(down.reloj.hora).toBe('2026-12-16T08:00');
  expect(patients(down).toSorted()).toEqual([...people]);
  expect(down.resumen.pendientes_de_box).toBe(6);
  expect(down.sistema_camas.estado).toBe('caido');
  // La cola siguió su curso: C2 se excedió y nadie dependió del sistema de camas.
  expect(alerts(down, 'tiempo_excedido').length).toBeGreaterThanOrEqual(4);

  app.controlSimulator(turnId, { caido: false });
  beds.calls.length = 0;
  await timers.advance(PROBE_PAUSE + FAILED_ROUND);
  const up = board();
  expect(up.cola.map(({ asignacion }) => asignacion?.estado)).toEqual(Array(6).fill('asignado'));
  const [first = '', ...rest] = beds.keys;
  const byPriority = patients(up).map(keyFor);
  expect(rest).toEqual(byPriority.filter((key) => key !== first));
  expect(beds.boxes.size).toBe(6);
  expect(up.sistema_camas.estado).toBe('disponible');
});

test('las métricas cuentan rondas, intentos y resultados', async () => {
  const { send, request, beds, timers, app, turnId, advanceTo } = pausedTurn();
  const replies = [503, 503, 503, 'ok'] as const;
  beds.reply = ({ patientId }) =>
    patientId === 'P' ? (replies[beds.calls.length - 1] ?? 503) : 503;
  send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 5));
  request('P');
  await timers.advance(FAILED_ROUND + PROBE_PAUSE);
  request('Q');
  await timers.advance(FAILED_ROUND);
  advanceTo('07:12');

  const { camas } = app.metrics(turnId);
  const results: Partial<Record<AttemptResult, number>> = { asignado: 1, no_disponible: 6 };
  expect(camas).toMatchObject({
    solicitudes: 2,
    intentos: 7,
    reintentos: 4,
    intentos_por_resultado: results,
    rondas: 3,
    rondas_agotadas: 2,
    pendientes: 1,
    pendiente_mas_antiguo_min: 12,
    boxes_sin_uso: 0,
    hasta_box_ms: { mediana: FAILED_ROUND + PROBE_PAUSE, p95: FAILED_ROUND + PROBE_PAUSE },
  });
});

test('las métricas separan cada resultado, los boxes sin uso y el pendiente más antiguo', async () => {
  const { send, request, beds, timers, app, turnId, advanceTo } = pausedTurn();
  for (const name of ['A', 'B', 'C', 'D']) send(...waiting(name, '07:00'));
  beds.reply = () => 'ok';
  request('A');
  await timers.advance(0);
  beds.reply = () => 409;
  request('B');
  await timers.advance(0);
  const replies = ['lost', { body: null }, 503] as const;
  beds.reply = () => replies[beds.calls.length - 3] ?? 503;
  request('C');
  await timers.advance(3_000 + FAILED_ROUND);
  advanceTo('07:10');
  beds.reply = () => 503;
  request('D');
  await timers.advance(FAILED_ROUND);
  advanceTo('07:15');
  beds.reply = () => 'silent';
  request('C');
  send(careStart('IA', '07:15', 'A', 'BOX-7'), careStart('IC', '07:15', 'C', 'BOX-8'));
  expect(app.metrics(turnId).camas).toMatchObject({
    intentos: 9,
    intentos_por_resultado: {
      asignado: 1,
      no_disponible: 4,
      tiempo_agotado: 1,
      error_de_red: 0,
      respuesta_invalida: 1,
      rechazado: 1,
      interrumpido: 1,
    },
    pendientes: 1,
    pendiente_mas_antiguo_min: 5,
    boxes_sin_uso: 1,
  });
});

test('las métricas distinguen quién sigue pendiente y desde cuándo espera el más antiguo', async () => {
  const { send, request, beds, timers, app, turnId, advanceTo, board } = pausedTurn();
  send(...waiting('A', '07:00'), ...waiting('B', '07:00'), ...waiting('C', '07:00'));
  request('A');
  await timers.advance(0);
  expect(app.metrics(turnId).camas).toMatchObject({
    pendientes: 0,
    pendiente_mas_antiguo_min: null,
  });
  expect(board().resumen.pendientes_de_box).toBe(0);
  beds.reply = () => 503;
  request('B');
  await timers.advance(FAILED_ROUND);
  advanceTo('07:05');
  request('C');
  await timers.advance(FAILED_ROUND);
  advanceTo('07:12');
  expect(app.metrics(turnId).camas).toMatchObject({
    pendientes: 2,
    pendiente_mas_antiguo_min: 12,
  });
  expect(board().resumen.pendientes_de_box).toBe(2);
});

test('el historial de una persona incluye los intentos de su solicitud', async () => {
  const { send, request, timers, app, turnId } = pausedTurn();
  send(...waiting('P', '07:00'));
  request();
  await timers.advance(0);
  const attempts = app
    .patient(turnId, 'P')
    .historial.filter(({ tipo }) => tipo === 'intento_de_asignacion');
  expect(attempts).toMatchObject([{ paciente_id: 'P', estado_nuevo: 'asignado' }]);
});

test('la bitácora cuenta la solicitud de principio a fin, sin repetir cada reintento', async () => {
  const { send, request, beds, timers, app, turnId } = pausedTurn();
  beds.reply = () => 503;
  send(...waiting('P', '07:00'));
  request();
  await timers.advance(FAILED_ROUND + 2 * (PROBE_PAUSE + FAILED_ROUND));
  beds.reply = () => 'ok';
  await timers.advance(PROBE_PAUSE);
  send(careStart('I', '07:05', 'P', 'BOX-1'));
  expect(
    fullLog(app, turnId)
      .filter(({ tipo }) => tipo === 'asignacion')
      .map(({ estado_anterior, estado_nuevo }) => [estado_anterior, estado_nuevo]),
  ).toEqual([
    [null, 'solicitando'],
    ['solicitando', 'pendiente_de_box'],
    ['pendiente_de_box', 'asignado'],
    ['asignado', 'cerrada'],
  ]);
});
