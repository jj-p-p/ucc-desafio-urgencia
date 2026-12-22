import { describe, expect, test } from 'vitest';
import {
  alerts,
  arrival,
  emptyTurn,
  errorCode,
  faultyStore,
  fullLog,
  HOUR,
  MINUTE,
  officialTurn,
  startService,
  time,
  triage,
  waiting,
} from './support.ts';

const DAY = 24 * HOUR;
const watch = { board: () => {}, ended: () => {} };

describe('ritmo real', () => {
  test('sin eventos ni pantallas, a los 11 minutos se alerta un C2', async () => {
    const { timers, send, log, board } = emptyTurn();
    send(...waiting('P', '06:00', 2));
    await timers.advance(11 * MINUTE - 1);
    expect(log().some(({ tipo }) => tipo === 'tiempo_excedido')).toBe(false);
    await timers.advance(1);

    expect(log().at(-1)).toMatchObject({
      tipo: 'tiempo_excedido',
      hora: time('06:11'),
      registrada_a_las: time('06:11'),
    });
    expect(alerts(board(), 'tiempo_excedido')).toMatchObject([{ nivel: 2, vigente: true }]);
  });

  test('un evento aceptado cuenta como la hora actual; recibir otros no atrasa el reloj', async () => {
    const { timers, send, board } = emptyTurn();
    await timers.advance(90_000);
    expect(board().reloj.hora).toBe(time('06:01'));
    send(arrival('L', '10:00'));
    await timers.advance(59_999);
    expect(board().reloj.hora).toBe(time('10:00'));
    send(arrival('M', '09:00', 'Q'));
    await timers.advance(1);
    expect(board().reloj.hora).toBe(time('10:01'));
  });

  test('un evento de la hora actual que llega a mitad de minuto no lo alarga', async () => {
    const { timers, send, board } = emptyTurn();
    for (let count = 1; count <= 5; count++) {
      await timers.advance(50_000);
      send(arrival(`L${count}`, board().reloj.hora, `P${count}`));
    }
    expect(board().reloj.hora).toBe(time('06:04'));
  });

  test('tras un reinicio recupera los minutos detenido y registra cada cruce con su hora', () => {
    const service = emptyTurn();
    service.send(...waiting('P', '06:00', 3));
    const { app } = service.restart(125 * MINUTE + 30_000);

    const { reloj } = app.board(service.turnId);
    expect(reloj).toMatchObject({ hora: time('08:05'), estado: 'en_marcha', velocidad: 'real' });
    const recovered = fullLog(app, service.turnId).filter(({ tipo }) =>
      ['tiempo_excedido', 'escalamiento'].includes(tipo),
    );
    expect(recovered.map(({ hora, registrada_a_las }) => [hora, registrada_a_las])).toEqual([
      [time('07:01'), time('08:05')],
      [time('08:01'), time('08:05')],
    ]);
  });

  test.each([1, 3])(
    'tras %i días detenido llega al fin del turno, en pausa y con todos',
    (days) => {
      const service = emptyTurn();
      service.send(...waiting('P', '06:00', 5), arrival('Q-1', '06:00', 'Q'));
      const { app } = service.restart(days * DAY);

      const board = app.board(service.turnId);
      expect(board.reloj).toMatchObject({ hora: time('2026-12-17T06:00'), estado: 'en_pausa' });
      expect(board.cola).toMatchObject([
        { paciente_id: 'P', espera_min: 1_440, categoria_efectiva: 4 },
      ]);
      expect(board.esperando_triage).toMatchObject([{ paciente_id: 'Q', espera_min: 1_440 }]);
      // El tiempo detenido no cuenta como falta de uso.
      expect(board.turno.expira_en).not.toBeNull();
      const again = service.restart(days * DAY).app.board(service.turnId);
      expect(again.reloj).toEqual(board.reloj);
    },
  );

  test('una jornada a ritmo real recupera también los eventos que tocaban', () => {
    const service = officialTurn();
    service.app.controlClock(service.turnId, { accion: 'reproducir', velocidad: 'real' });
    const { app } = service.restart(6 * HOUR);
    const { cola } = app.board(service.turnId);
    const reference = officialTurn();
    expect(cola).toEqual(reference.advanceTo('12:00').cola);
  });

  test('dos reinicios seguidos no pierden ni inventan minutos', () => {
    const first = emptyTurn();
    const second = first.restart(90_000).restart(90_000);
    expect(second.app.board(first.turnId).reloj.hora).toBe(time('06:03'));
  });

  test('el minuto se cuenta desde que partió el turno, también tras un reinicio', async () => {
    const service = startService();
    service.shiftWallClock(20_000);
    const { turno_id } = service.app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno;
    const hourOf = ({ app }: Pick<typeof service, 'app'>) => app.board(turno_id).reloj.hora;
    await service.timers.advance(59_999);
    expect(hourOf(service)).toBe(time('06:00'));
    await service.timers.advance(1);
    expect(hourOf(service)).toBe(time('06:01'));

    await service.timers.advance(30_000);
    const after = service.restart();
    await after.timers.advance(29_999);
    expect(hourOf(after)).toBe(time('06:01'));
    await after.timers.advance(1);
    expect(hourOf(after)).toBe(time('06:02'));
  });

  test('si atrasan la hora del equipo, el turno sigue avanzando desde donde estaba', async () => {
    const { timers, board, shiftWallClock } = emptyTurn();
    await timers.advance(10 * MINUTE);
    shiftWallClock(-3 * HOUR);
    await timers.advance(10 * MINUTE);
    expect(board().reloj.hora >= time('06:18')).toBe(true);
    expect(board().reloj.hora <= time('06:20')).toBe(true);
  });
});

describe('reproducir la jornada', () => {
  test.each([
    [0.5, '06:05'],
    [1, '06:10'],
    [5, '06:50'],
    [15, '08:30'],
  ] as const)('a %d min por segundo, en 10 segundos llega a las %s', async (speed, hour) => {
    const { app, turnId, timers, board, log } = officialTurn();
    app.controlClock(turnId, { accion: 'reproducir', velocidad: speed });
    await timers.advance(10_000);
    expect(board().reloj).toMatchObject({ hora: time(hour), estado: 'en_marcha' });
    const pace = String(speed).replace('.', ',');
    expect(log().find(({ tipo }) => tipo === 'reloj')?.detalle).toBe(
      `Reloj a ${pace} min por segundo.`,
    );
  });

  test('en pausa no pasa el tiempo, y al seguir parte de donde estaba', async () => {
    const { app, turnId, timers, board } = officialTurn();
    expect(board().reloj).toMatchObject({ estado: 'en_pausa', eventos_por_reproducir: 311 });
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    await timers.advance(2_000);
    app.controlClock(turnId, { accion: 'pausar' });
    await timers.advance(HOUR);
    expect(board().reloj).toMatchObject({ hora: time('06:10'), estado: 'en_pausa' });
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 });
    await timers.advance(1_000);
    expect(board().reloj.hora).toBe(time('06:11'));
  });

  test('cambiar de ritmo real a rápido se nota de inmediato', async () => {
    const { app, turnId, timers, board } = emptyTurn();
    await timers.advance(10_000);
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 15 });
    await timers.advance(1_000);
    expect(board().reloj.hora).toBe(time('06:15'));
  });

  test('al volver a ritmo real sigue en marcha sin pantallas', async () => {
    const { app, turnId, timers, board } = officialTurn();
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    await timers.advance(1_000);
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 'real' });
    await timers.advance(20 * MINUTE);
    expect(board().reloj).toMatchObject({ hora: time('06:25'), estado: 'en_marcha' });
  });

  test('recibir eventos seguidos no detiene la reproducción', async () => {
    const { app, turnId, timers, board, send } = officialTurn();
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    for (let count = 0; count < 20; count++) {
      await timers.advance(100);
      send(arrival('X', '06:00', 'X'));
    }
    expect(board().reloj.hora).toBe(time('06:10'));
  });

  test('guarda a lo más una vez por paso y solo si cambió el minuto', async () => {
    let transactions = 0;
    const { store } = faultyStore();
    const counting = new Proxy(store, {
      get(target, property: keyof typeof store) {
        if (property === 'transaction') transactions += 1;
        return target[property];
      },
    });
    const { app, turnId, timers } = officialTurn({ store: counting });
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 });
    transactions = 0;
    await timers.advance(10_000);
    expect(transactions).toBe(10);
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 15 });
    transactions = 0;
    await timers.advance(10_000);
    expect(transactions).toBe(40);
  });

  test('sin pantallas se pausa a los 5 minutos; con una conectada, sigue', async () => {
    const { app, turnId, timers, board, log } = officialTurn();
    const leave = app.subscribe(turnId, watch);
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 });
    await timers.advance(6 * MINUTE);
    expect(board().reloj.estado).toBe('en_marcha');
    leave();
    await timers.advance(5 * MINUTE - 1);
    expect(board().reloj.estado).toBe('en_marcha');
    await timers.advance(MINUTE);
    expect(board().reloj.estado).toBe('en_pausa');
    expect(log().at(-1)).toMatchObject({ tipo: 'reloj', estado_nuevo: 'en_pausa' });
  });

  test('sin ninguna pantalla, el plazo para pausar empieza al reproducir', async () => {
    const { app, turnId, timers, board } = officialTurn();
    await timers.advance(30 * MINUTE);
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 });
    await timers.advance(4 * MINUTE);
    expect(board().reloj.estado).toBe('en_marcha');
    await timers.advance(2 * MINUTE);
    expect(board().reloj.estado).toBe('en_pausa');
  });

  test('tras un reinicio parte en pausa, en la última hora guardada', async () => {
    const service = officialTurn();
    service.app.controlClock(service.turnId, { accion: 'reproducir', velocidad: 5 });
    await service.timers.advance(3_000);
    const before = service.board();
    const after = service.restart(HOUR).app.board(service.turnId);
    expect(after.reloj).toEqual({ ...before.reloj, estado: 'en_pausa' });
    expect(after.cola).toEqual(before.cola);
  });

  test('si un paso no se puede guardar, el siguiente recupera lo que faltó', async () => {
    const faulty = faultyStore();
    const { app, turnId, timers, board, logs } = officialTurn({ store: faulty.store });
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    faulty.fail('updateTurn');
    await timers.advance(2_000);
    expect(board().reloj.hora).toBe(time('06:00'));
    expect(logs.length).toBeGreaterThan(0);
    faulty.fail(null);
    await timers.advance(1_000);
    expect(board().reloj.hora).toBe(time('06:15'));
    expect(app.metrics(turnId).eventos.recibidos).toBeGreaterThan(3);
  });
});

describe('la jornada se detiene en su último evento', () => {
  const LAST = time('18:37');

  test.each([[1], [5], [15], ['real']])('a ritmo %s', async (velocidad) => {
    const { app, turnId, advanceTo, board, timers, log } = officialTurn();
    expect(advanceTo('18:30').reloj).toMatchObject({ ultimo_evento_guion: LAST, aviso: null });
    app.controlClock(turnId, { accion: 'reproducir', velocidad });
    await timers.advance(velocidad === 'real' ? 7 * MINUTE - 1 : 250);
    expect(board().reloj).toMatchObject({ estado: 'en_marcha', aviso: null });
    await timers.advance(30 * MINUTE);
    expect(board().reloj).toMatchObject({
      hora: LAST,
      estado: 'en_pausa',
      eventos_por_reproducir: 0,
      aviso: 'fin_de_jornada',
    });
    expect(log().at(-1)).toMatchObject({
      tipo: 'reloj',
      hora: LAST,
      detalle: 'Reloj en pausa: la jornada de ejemplo terminó a las 18:37.',
    });
  });

  test('también tras un reinicio a ritmo real, y el aviso sobrevive a otro', () => {
    const service = officialTurn();
    service.advanceTo('12:00');
    service.app.controlClock(service.turnId, { accion: 'reproducir', velocidad: 'real' });
    const after = service.restart(20 * HOUR);
    const expected = { hora: LAST, estado: 'en_pausa', aviso: 'fin_de_jornada' };
    expect(after.app.board(service.turnId).reloj).toMatchObject(expected);
    expect(after.restart(HOUR).app.board(service.turnId).reloj).toMatchObject(expected);
  });

  test('se puede seguir desde ahí hasta el fin del turno', async () => {
    const { app, turnId, advanceTo, board, timers } = officialTurn();
    expect(advanceTo('18:37').reloj.aviso).toBe('fin_de_jornada');
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    expect(board().reloj.aviso).toBeNull();
    await timers.advance(1_000);
    expect(board().reloj).toMatchObject({ hora: time('18:42'), estado: 'en_marcha', aviso: null });
    await timers.advance(4 * MINUTE);
    expect(board().reloj).toMatchObject({
      hora: '2026-12-17T06:00',
      estado: 'en_pausa',
      aviso: null,
    });
  });

  test('«Avanzar hasta» pasa de largo', () => {
    const { advanceTo } = officialTurn();
    expect(advanceTo('2026-12-17T03:50').reloj).toMatchObject({
      hora: '2026-12-17T03:50',
      aviso: null,
    });
  });

  test('las solicitudes de box siguen, a la hora en que se detuvo', async () => {
    const { app, turnId, advanceTo, board, beds, timers } = officialTurn();
    advanceTo('18:30');
    const [first] = board().cola;
    beds.reply = () => 503;
    app.requestBox(turnId, first?.paciente_id ?? '');
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    await timers.advance(5_000);
    expect(board().reloj.aviso).toBe('fin_de_jornada');
    beds.reply = () => 'ok';
    await timers.advance(30_000);
    expect(board().cola[0]?.asignacion).toMatchObject({ estado: 'asignado' });
    expect(board().reloj.hora).toBe(LAST);
  });

  test('un turno sin jornada no tiene dónde detenerse', () => {
    expect(emptyTurn().board().reloj).toMatchObject({ ultimo_evento_guion: null, aviso: null });
  });
});

describe('órdenes del reloj', () => {
  test('no retrocede ni pasa del fin; llegar al fin lo detiene', () => {
    const { app, turnId, advanceTo, board } = emptyTurn();
    advanceTo('08:00');
    expect(errorCode(() => advanceTo('07:59'))).toBe('estado_no_permite');
    expect(errorCode(() => advanceTo('2026-12-17T06:01'))).toBe('solicitud_invalida');
    expect(board().reloj).toMatchObject({ hora: time('08:00'), estado: 'en_marcha' });

    expect(advanceTo('2026-12-17T06:00').reloj.estado).toBe('en_pausa');
    expect(errorCode(() => app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 }))).toBe(
      'estado_no_permite',
    );
  });

  test.each([
    [null],
    [[]],
    [{}],
    [{ accion: 'retroceder' }],
    [{ accion: 'reproducir' }],
    [{ accion: 'reproducir', velocidad: 2 }],
    [{ accion: 'avanzar', hasta: '08:00' }],
  ])('rechaza %j', (command) => {
    const { app, turnId } = emptyTurn();
    expect(errorCode(() => app.controlClock(turnId, command))).toBe('solicitud_invalida');
  });

  test('pausar dos veces no agrega registros', () => {
    const { app, turnId, log } = officialTurn();
    app.controlClock(turnId, { accion: 'pausar' });
    expect(log()).toEqual([]);
  });

  test('avanzar hasta la hora actual no es un error', () => {
    const { advanceTo, board } = emptyTurn();
    advanceTo('08:00');
    expect(errorCode(() => advanceTo('08:00'))).toBeNull();
    expect(board().reloj.hora).toBe(time('08:00'));
  });

  test('en pausa, llegar al fin no anota otra pausa', () => {
    const { advanceTo, log } = officialTurn();
    expect(advanceTo('2026-12-17T06:00').reloj.estado).toBe('en_pausa');
    expect(log().filter(({ tipo }) => tipo === 'reloj')).toMatchObject([
      {
        estado_anterior: null,
        estado_nuevo: null,
        detalle: expect.stringMatching(/^El turno terminó/),
      },
    ]);
  });

  test('una espera se mide con la hora clínica, no con la del equipo', () => {
    const { send, advanceTo } = emptyTurn();
    send(arrival('L', '06:00'), triage('T', '06:05', 3));
    expect(advanceTo('07:05').cola).toMatchObject([{ espera_min: 60, excedido_min: 0 }]);
    expect(advanceTo('07:06').cola).toMatchObject([{ espera_min: 61, excedido_min: 1 }]);
  });
});
