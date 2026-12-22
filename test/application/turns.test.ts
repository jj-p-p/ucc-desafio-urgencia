import { describe, expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
import { LIMITS } from '../../src/application/limits.ts';
import type { Board, CategoryNumber } from '../../src/contract.ts';
import {
  assignmentOf,
  careStart,
  emptyTurn,
  errorCode,
  faultyStore,
  HOUR,
  MINUTE,
  officialTurn,
  patients,
  type Service,
  shortcuts,
  startService,
  time,
  waiting,
} from './support.ts';

const quiet = { board: () => {}, ended: () => {} };

/** Pantalla que anota lo que recibe. */
function screen() {
  const boards: Board[] = [];
  let ended = 0;
  return {
    boards,
    get ended() {
      return ended;
    },
    listener: {
      board: (board: Board) => boards.push(board),
      ended: () => {
        ended += 1;
      },
    },
  };
}

describe('crear un turno', () => {
  test('el oficial parte en pausa a la hora del primer evento, con todo por llegar', () => {
    const { board, beds, turnId } = officialTurn();
    expect(board()).toMatchObject({
      arranque: 'arranque-1',
      version: 1,
      turno: { datos: 'oficial', creado_en: '2026-12-22T14:00:00.000Z' },
      reloj: {
        hora: time('06:00'),
        estado: 'en_pausa',
        inicio: time('06:00'),
        fin: time('2026-12-17T06:00'),
        eventos_por_reproducir: 311,
      },
      simulador: { semilla: 42, caido: false, escala_de_tiempo: 1 },
      cola: [],
    });
    expect(beds.opened).toEqual([{ turnId, seed: 42 }]);
  });

  test('el vacío parte en marcha a ritmo real, con la semilla pedida', () => {
    const { app, beds } = startService();
    const board = app.createTurn({ datos: 'vacio', inicio: time('20:00'), semilla: 7.5 });
    expect(board.reloj).toMatchObject({
      hora: time('20:00'),
      estado: 'en_marcha',
      velocidad: 'real',
      eventos_por_reproducir: 0,
    });
    expect(board.simulador.semilla).toBe(7.5);
    expect(beds.opened[0]?.seed).toBe(7.5);
  });

  test.each([
    [undefined],
    [[]],
    [{}],
    [{ datos: 'otro' }],
    [{ datos: 'vacio' }],
    [{ datos: 'vacio', inicio: '2026-02-30T10:00' }],
    [{ datos: 'vacio', inicio: '9999-12-31T10:00' }],
    [{ datos: 'vacio', inicio: '0000-01-01T10:00' }],
    [{ datos: 'oficial', inicio: '2026-12-16T06:00' }],
    [{ datos: 'oficial', semilla: '7' }],
    [{ datos: 'oficial', semilla: Number.POSITIVE_INFINITY }],
  ])('rechaza %j', (request) => {
    const { app } = startService();
    expect(errorCode(() => app.createTurn(request))).toBe('solicitud_invalida');
    expect(app.activeTurns()).toBe(0);
  });

  test('lo inválido dice qué hay que corregir', () => {
    const { app } = startService();
    const { turno_id } = app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno;
    const details = (work: () => unknown) => {
      try {
        work();
      } catch (error) {
        if (error instanceof ApplicationError) return error.details;
      }
      return null;
    };
    const clock = (command: unknown) => details(() => app.controlClock(turno_id, command));
    expect([
      details(() => app.createTurn(null)),
      details(() => app.createTurn({ datos: 'otro' })),
      details(() => app.createTurn({ datos: 'vacio', inicio: '9999-12-31T10:00' })),
      details(() => app.createTurn({ datos: 'oficial', inicio: time('06:00') })),
      details(() => app.createTurn({ datos: 'oficial', semilla: '7' })),
      clock({ accion: 'retroceder' }),
      clock({ accion: 'reproducir', velocidad: 2 }),
      clock({ accion: 'avanzar', hasta: time('2026-12-17T06:01') }),
      details(() => app.controlSimulator(turno_id, { caido: 1 })),
      details(() => app.log(turno_id, -1, 1)),
      details(() => app.log(turno_id, 0, 0)),
    ]).toEqual([
      ['el cuerpo debe ser un objeto'],
      ['datos: debe ser oficial, vacio, en_vivo o simulada'],
      ['inicio: fuera de rango'],
      ['inicio: no se indica con la jornada de ejemplo ni en un turno simulado'],
      ['semilla: debe ser un número'],
      ['accion: debe ser reproducir, pausar o avanzar'],
      ['velocidad: debe ser "real", 0.5, 1, 5 o 15'],
      ['hasta: el turno termina el 2026-12-17T06:00'],
      ['caido: debe ser verdadero o falso'],
      ['desde: debe ser un número entero desde 0'],
      ['limite: debe ser un número entero de 1 a 200'],
    ]);
    expect(clock({ accion: 'avanzar', hasta: '08:00' })).toMatchObject([
      expect.stringMatching(/^hasta: /),
    ]);
    expect(details(() => app.createTurn({ datos: 'vacio', inicio: '08:00' }))).toMatchObject([
      expect.stringMatching(/^inicio: /),
    ]);
    expect(details(() => app.queue(turno_id, 'x'))).toMatchObject([
      expect.stringMatching(/^corte: /),
    ]);
  });

  test('sin una jornada de ejemplo cargada solo se puede partir vacío', () => {
    const { app } = startService({ officialEvents: [] });
    expect(errorCode(() => app.createTurn({ datos: 'oficial' }))).toBe('solicitud_invalida');
    expect(errorCode(() => app.createTurn({ datos: 'vacio', inicio: time('06:00') }))).toBeNull();
  });

  test('si no se puede guardar, no queda un turno ni su espacio de camas', () => {
    const faulty = faultyStore();
    const { app, beds } = startService({ store: faulty.store });
    faulty.fail('insertTurn');
    expect(() => app.createTurn({ datos: 'oficial' })).toThrow('Disco lleno.');
    expect(app.activeTurns()).toBe(0);
    expect(beds.closed).toEqual(beds.opened.map(({ turnId }) => turnId));
  });

  test('admite el tope de turnos y ninguno más; al eliminar uno se libera el lugar', () => {
    const { app } = startService();
    const create = () => app.createTurn({ datos: 'vacio', inicio: time('06:00') });
    const first = create();
    for (let count = 1; count < LIMITS.maxTurns; count++) create();
    expect(app.activeTurns()).toBe(LIMITS.maxTurns);
    expect(errorCode(create)).toBe('sin_capacidad');
    expect(create).toThrow('Hay demasiados turnos abiertos. Intenta en unos minutos.');
    app.removeTurn(first.turno.turno_id);
    expect(errorCode(create)).toBeNull();
  });
});

describe('con todos los cupos ocupados', () => {
  /** El primero y el segundo tienen a alguien esperando; los demás se abren después. */
  async function fullService() {
    const service = startService();
    const { app, timers } = service;
    const create = () => app.createTurn({ datos: 'en_vivo', inicio: time('06:00') }).turno.turno_id;
    const waitingTurn = () => {
      const turnId = create();
      app.registerArrival(turnId, 'P', {});
      return turnId;
    };
    const [first, second] = [waitingTurn(), waitingTurn()];
    await timers.advance(MINUTE);
    app.board(first);
    await timers.advance(119 * MINUTE);
    while (app.activeTurns() < LIMITS.maxTurns) create();
    return { ...service, create, first, second };
  }
  const exists = ({ app }: Pick<Service, 'app'>, turnId: string) =>
    errorCode(() => app.log(turnId, 0, 1)) === null;

  test('sale el que lleva más tiempo sin uso entre los que pasaron 120 minutos', async () => {
    const service = await fullService();
    const { create, first, second } = service;
    create();
    expect(service.app.activeTurns()).toBe(LIMITS.maxTurns);
    expect([first, second].map((turnId) => exists(service, turnId))).toEqual([true, false]);
    // Al primero le falta un minuto... y mirar si existe lo acaba de usar.
    expect(errorCode(create)).toBe('sin_capacidad');
  });

  test('nunca sale uno con una pantalla conectada', async () => {
    const service = await fullService();
    const { app, create, first, second, timers } = service;
    app.subscribe(second, screen().listener);
    expect(errorCode(create)).toBe('sin_capacidad');
    await timers.advance(MINUTE);
    expect(errorCode(create)).toBeNull();
    expect([first, second].map((turnId) => exists(service, turnId))).toEqual([false, true]);
  });
});

describe('eliminar un turno', () => {
  test('borra todo, corta la ronda en curso y avisa a las pantallas', async () => {
    const { app, turnId, send, beds, timers, store } = emptyTurn();
    const view = screen();
    beds.reply = () => 'silent';
    send(...waiting('P', '07:00'));
    app.subscribe(turnId, view.listener);
    app.requestBox(turnId, 'P');
    app.removeTurn(turnId);

    expect(view.ended).toBe(1);
    expect(beds.closed).toEqual([turnId]);
    expect(errorCode(() => app.board(turnId))).toBe('turno_no_encontrado');
    expect(errorCode(() => app.removeTurn(turnId))).toBe('turno_no_encontrado');
    expect([store.turns(), store.receipts(turnId), store.attempts(turnId)]).toEqual([[], [], []]);
    await timers.advance(HOUR);
    expect(beds.calls).toHaveLength(1);
  });

  test('si el sistema de camas falla al cerrar, las pantallas igual saben que terminó', () => {
    const { app, turnId, beds } = emptyTurn();
    const view = screen();
    app.subscribe(turnId, view.listener);
    beds.close = () => {
      throw new Error('Disco lleno.');
    };
    expect(() => app.removeTurn(turnId)).toThrow('Disco lleno.');
    expect(view.ended).toBe(1);
    expect(app.activeTurns()).toBe(0);
  });

  test('si no se puede borrar, el turno sigue funcionando', () => {
    const faulty = faultyStore();
    const { app, turnId, board } = emptyTurn({ store: faulty.store });
    faulty.fail('deleteTurn');
    expect(() => app.removeTurn(turnId)).toThrow('Disco lleno.');
    expect(board().reloj.estado).toBe('en_marcha');
  });
});

describe('vencimiento', () => {
  const minutes = (count: number) => count * MINUTE;

  test('sin uso se elimina a los 120 minutos; una consulta válida renueva el plazo', async () => {
    const { app, turnId, timers, board, beds } = emptyTurn();
    await timers.advance(minutes(119));
    expect(board().turno.expira_en).toBe('2026-12-22T17:59:00.000Z');
    await timers.advance(minutes(60));
    expect(errorCode(() => app.receive(turnId, {}))).toBe('solicitud_invalida');
    await timers.advance(minutes(59));
    expect(app.activeTurns()).toBe(1);
    await timers.advance(minutes(1));
    expect(app.activeTurns()).toBe(0);
    expect(beds.closed).toEqual([turnId]);
  });

  test('si no se puede eliminar uno vencido, los demás se revisan igual y se reintenta', async () => {
    const faulty = faultyStore();
    const { app, timers, logs } = startService({ store: faulty.store });
    app.createTurn({ datos: 'vacio', inicio: time('06:00') });
    const { turno_id } = app.createTurn({ datos: 'oficial' }).turno;
    await timers.advance(minutes(116));
    app.controlClock(turno_id, { accion: 'reproducir', velocidad: 1 });
    faulty.fail('deleteTurn');
    await timers.advance(minutes(6));
    expect(app.activeTurns()).toBe(2);
    expect(logs.length).toBeGreaterThan(0);
    expect(app.board(turno_id).reloj.estado).toBe('en_pausa');
    faulty.fail(null);
    await timers.advance(minutes(1));
    expect(app.activeTurns()).toBe(1);
  });

  test('con una pantalla conectada no vence; al irse, el plazo parte de cero', async () => {
    const { app, turnId, timers } = emptyTurn();
    const view = screen();
    const leave = app.subscribe(turnId, view.listener);
    expect(view.boards[0]?.turno.expira_en).toBeNull();
    await timers.advance(minutes(600));
    leave();
    leave();
    await timers.advance(minutes(119));
    expect(app.activeTurns()).toBe(1);
    await timers.advance(minutes(1));
    expect(app.activeTurns()).toBe(0);
    expect(view.ended).toBe(0);
  });

  test('con una solicitud de box sin resolver dura 24 horas', async () => {
    const { app, turnId, timers, send, beds } = emptyTurn();
    beds.reply = () => 409;
    send(...waiting('P', '07:00'));
    app.requestBox(turnId, 'P');
    await timers.advance(minutes(1_439));
    expect(app.activeTurns()).toBe(1);
    await timers.advance(minutes(1));
    expect(app.activeTurns()).toBe(0);
  });

  test.each([
    ['en_vivo', ['arrive'], 24],
    ['en_vivo', ['arrive', 'classify'], 24],
    ['en_vivo', ['arrive', 'classify', 'passTo'], 24],
    ['en_vivo', ['arrive', 'classify', 'passTo', 'leave'], 2],
    ['en_vivo', [], 2],
    ['vacio', ['arrive', 'classify'], 2],
  ] as const)('%s con %j dura %i horas sin uso', async (datos, steps, hours) => {
    const service = startService();
    const { app, timers } = service;
    const turnId = app.createTurn({ datos, inicio: time('06:00') }).turno.turno_id;
    const turn = shortcuts(service, turnId);
    const run = {
      arrive: () => turn.arrive(),
      classify: () => turn.classify(3),
      passTo: () => turn.passTo('BOX-1'),
      leave: () => turn.leave(),
    };
    for (const step of steps) run[step]();
    await timers.advance(minutes(hours * 60 - 1));
    expect(app.activeTurns()).toBe(1);
    await timers.advance(minutes(1));
    expect(app.activeTurns()).toBe(0);
  });

  test('si la solicitud se resuelve, vuelve a regir el plazo corto', async () => {
    const { app, turnId, timers, send, beds } = emptyTurn();
    beds.reply = () => 'lost';
    send(...waiting('P', '07:00'));
    app.requestBox(turnId, 'P');
    await timers.advance(minutes(180));
    expect(app.activeTurns()).toBe(1);
    beds.reply = () => 'ok';
    await timers.advance(minutes(2));
    expect(app.activeTurns()).toBe(0);
  });

  test('una solicitud ya cerrada tampoco alarga el plazo', async () => {
    const { app, turnId, timers, send } = emptyTurn();
    send(...waiting('P', '07:00'));
    app.requestBox(turnId, 'P');
    await timers.advance(0);
    send(careStart('I', '07:05', 'P', 'BOX-1'));
    expect(app.patient(turnId, 'P').asignaciones).toMatchObject([{ estado: 'cerrada' }]);
    await timers.advance(minutes(121));
    expect(app.activeTurns()).toBe(0);
  });

  test('el último uso se guarda como máximo una vez por minuto', async () => {
    const { timers, board, store, app, turnId } = officialTurn();
    const saved = () => store.turns()[0]?.lastUsedAt;
    await timers.advance(59_999);
    board();
    expect(saved()).toBe('2026-12-22T14:00:00.000Z');
    await timers.advance(1);
    app.metrics(turnId);
    expect(saved()).toBe('2026-12-22T14:01:00.000Z');
  });

  test('si no se puede guardar el último uso, el tablero igual se ve', async () => {
    const faulty = faultyStore();
    const { timers, board } = officialTurn({ store: faulty.store });
    await timers.advance(minutes(2));
    faulty.fail('updateTurn');
    expect(board().reloj.hora).toBe(time('06:00'));
  });
});

describe('pantallas', () => {
  test('reciben el tablero actual y uno por cada cambio, con versión creciente', () => {
    const { app, turnId, send } = emptyTurn();
    const view = screen();
    const leave = app.subscribe(turnId, view.listener);
    send(...waiting('P', '07:00'));
    expect(view.boards.map(({ version }) => version)).toEqual([1, 2, 3]);
    expect(view.boards.map(patients)).toEqual([[], [], ['P']]);
    leave();
    send(careStart('I', '07:01'));
    expect(view.boards).toHaveLength(3);
  });

  test('una pantalla que falla no afecta a las demás ni a la orden', () => {
    const { app, turnId, send, logs } = emptyTurn();
    let calls = 0;
    app.subscribe(turnId, {
      board() {
        calls += 1;
        if (calls > 1) throw new Error('Se cortó.');
      },
      ended() {},
    });
    const view = screen();
    app.subscribe(turnId, view.listener);
    expect(send(...waiting('P', '07:00'))).toMatchObject([
      { resultado: 'aceptado' },
      { resultado: 'aceptado' },
    ]);
    expect(view.boards).toHaveLength(3);
    expect(logs).toHaveLength(2);
  });

  test('una que falla de entrada no queda conectada', async () => {
    const { app, turnId, timers } = emptyTurn();
    const broken = () => {
      throw new Error('Se cortó.');
    };
    expect(() => app.subscribe(turnId, { board: broken, ended() {} })).toThrow('Se cortó.');
    await timers.advance(120 * MINUTE);
    expect(app.activeTurns()).toBe(0);
  });

  test('hasta 4 por turno y 200 en total', () => {
    const { app } = startService();
    const create = () => app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno.turno_id;
    const first = create();
    const leave = app.subscribe(first, quiet);
    // Cada pantalla es un objeto distinto, como cada conexión.
    for (let count = 1; count < LIMITS.maxStreamsPerTurn; count++) {
      app.subscribe(first, { ...quiet });
    }
    expect(errorCode(() => app.subscribe(first, { ...quiet }))).toBe('demasiadas_solicitudes');

    for (let used = LIMITS.maxStreamsPerTurn; used < LIMITS.maxStreams; ) {
      const turnId = create();
      for (let count = 0; count < LIMITS.maxStreamsPerTurn; count++, used++) {
        app.subscribe(turnId, { ...quiet });
      }
    }
    const last = create();
    expect(errorCode(() => app.subscribe(last, quiet))).toBe('sin_capacidad');
    expect(() => app.subscribe(last, quiet)).toThrow('demasiadas pantallas conectadas');
    leave();
    expect(errorCode(() => app.subscribe(last, quiet))).toBeNull();
  });
});

describe('rondas a la vez', () => {
  test('hasta 8 por turno; la novena se puede pedir cuando termina una', async () => {
    const { app, turnId, send, beds, timers, board } = emptyTurn();
    beds.reply = () => 'silent';
    const people = Array.from({ length: 9 }, (_, index) => `P${index}`);
    for (const name of people) send(...waiting(name, '07:00'));
    for (const name of people.slice(0, 8)) app.requestBox(turnId, name);
    expect(errorCode(() => app.requestBox(turnId, 'P8'))).toBe('demasiadas_solicitudes');
    expect(() => app.requestBox(turnId, 'P8')).toThrow(
      'No se pidió box para P8: hay demasiadas solicitudes a la vez. Elige el box a mano o pídelo otra vez en unos segundos.',
    );
    expect(board().siguiente_sin_box).toBe('P8');
    // Repetir una en curso no ocupa otro lugar.
    expect(errorCode(() => app.requestBox(turnId, 'P0'))).toBeNull();

    beds.reply = () => 'ok';
    await timers.advance(3_250);
    expect(errorCode(() => app.requestBox(turnId, 'P8'))).toBeNull();
  });

  test('una C1 pide box aunque los demás ocupen los 8 lugares, y tiene su propio tope', async () => {
    const { app, turnId, send, beds } = emptyTurn();
    beds.reply = () => 'silent';
    const request = (name: string, category: CategoryNumber) => {
      send(...waiting(name, '07:00', category));
      return errorCode(() => app.requestBox(turnId, name));
    };
    for (let index = 0; index < 8; index++) expect(request(`C3-${index}`, 3)).toBeNull();
    expect(request('C4', 4)).toBe('demasiadas_solicitudes');
    for (let index = 0; index < 8; index++) expect(request(`C1-${index}`, 1)).toBeNull();
    expect(beds.keys).toHaveLength(16);
    expect(request('C1-8', 1)).toBe('demasiadas_solicitudes');
  });

  test('una C1 pendiente se reintenta de fondo aunque los demás ocupen los 8 lugares', async () => {
    const { app, turnId, send, beds, timers, board } = emptyTurn();
    beds.reply = () => 503;
    send(...waiting('C1', '07:00', 1));
    app.requestBox(turnId, 'C1');
    await timers.advance(750 + 14_000);
    beds.reply = ({ patientId }) => (patientId === 'C1' ? 'ok' : 'silent');
    for (let index = 0; index < 8; index++) {
      send(...waiting(`C3-${index}`, '07:00', 3));
      app.requestBox(turnId, `C3-${index}`);
    }
    await timers.advance(1_000);
    expect(assignmentOf(board(), 'C1')?.estado).toBe('asignado');
  });

  test('hasta 100 en total; un turno eliminado libera las suyas', async () => {
    const { app, beds, timers } = startService();
    beds.reply = () => 'silent';
    const create = () => app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno.turno_id;
    const request = (turnId: string, name: string) => {
      for (const event of waiting(name, '07:00')) app.receive(turnId, event);
      return errorCode(() => app.requestBox(turnId, name));
    };
    const turnIds = Array.from({ length: LIMITS.maxConcurrentRounds / 5 }, create);
    for (const turnId of turnIds) {
      for (const name of ['A', 'B', 'C', 'D', 'E']) expect(request(turnId, name)).toBeNull();
    }
    const last = create();
    expect(request(last, 'P')).toBe('sin_capacidad');
    app.removeTurn(turnIds[0] ?? '');
    await timers.advance(0);
    expect(request(last, 'P')).toBeNull();
  });
});

test('provocar y terminar una caída queda guardado, anotado y a la vista', () => {
  const { app, turnId, beds, board, log, store } = emptyTurn();
  expect(app.controlSimulator(turnId, { caido: true })).toEqual({
    semilla: 42,
    caido: true,
    escala_de_tiempo: 1,
  });
  expect(beds.isDown(turnId)).toBe(true);
  expect(store.turns()[0]?.bedSystemDown).toBe(true);
  app.controlSimulator(turnId, { caido: true });
  expect(board().simulador.caido).toBe(true);
  app.controlSimulator(turnId, { caido: false });
  expect(beds.isDown(turnId)).toBe(false);
  expect(log().map(({ tipo, estado_nuevo }) => [tipo, estado_nuevo])).toEqual([
    ['simulador', 'caido'],
    ['simulador', 'disponible'],
  ]);
  expect(errorCode(() => app.controlSimulator(turnId, { caido: 1 }))).toBe('solicitud_invalida');
});

test('cerrar el servicio corta todo sin eliminar turnos ni avisar que terminaron', async () => {
  const service = emptyTurn();
  const { app, turnId, send, beds, timers, store } = service;
  const view = screen();
  beds.reply = () => 'silent';
  send(...waiting('P', '07:00'));
  app.requestBox(turnId, 'P');
  app.subscribe(turnId, view.listener);
  await app.close();

  expect(timers.pending).toBe(0);
  expect(view.ended).toBe(0);
  expect(beds.closed).toEqual([]);
  expect(store.turns()).toHaveLength(1);
  for (const work of [
    () => app.board(turnId),
    () => app.createTurn({ datos: 'oficial' }),
    () => app.receive(turnId, {}),
  ]) {
    expect(errorCode(work)).toBe('sin_capacidad');
  }
  beds.reply = () => 'ok';
  const after = service.restart();
  await after.timers.advance(0);
  expect(after.app.board(turnId)).toMatchObject({
    arranque: 'arranque-2',
    cola: [{ asignacion: { estado: 'asignado' } }],
  });
});

test('ninguna línea del registro del servicio lleva el identificador del turno', async () => {
  const faulty = faultyStore();
  const { app, turnId, timers, logs, send } = emptyTurn({ store: faulty.store });
  send(...waiting('P', '07:00'));
  app.requestBox(turnId, 'P');
  faulty.fail('transaction');
  await timers.advance(2 * MINUTE);
  expect(logs.length).toBeGreaterThan(1);
  expect(JSON.stringify(logs)).not.toContain(turnId);
});
