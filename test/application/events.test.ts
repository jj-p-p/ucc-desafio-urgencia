import { describe, expect, test } from 'vitest';
import type { QueueRow } from '../../src/contract.ts';
import { acceptanceExamples, officialEvents, readFixture } from '../support/fixtures.ts';
import {
  alerts,
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  faultyStore,
  officialTurn,
  patients,
  shortcuts,
  time,
  triage,
  waiting,
} from './support.ts';

const examples = acceptanceExamples();
const short = ({ paciente_id, categoria_efectiva, escalada }: QueueRow) => ({
  paciente_id,
  categoria_efectiva,
  escalada,
});

describe('jornada oficial', () => {
  test('avanzar hasta las 11:05 y las 12:00 da las colas, los conteos y los rechazos oficiales', () => {
    const { advanceTo, app, turnId } = officialTurn();
    const { criterios_1_y_2: first, dia_completo: day } = examples;

    const atFirst = advanceTo('11:05');
    const wanted = new Set(first.cola_esperada.map(({ paciente_id }) => paciente_id));
    expect(
      atFirst.cola
        .filter(({ paciente_id }) => wanted.has(paciente_id))
        .map((row) => ({ ...short(row), motivo: row.motivo })),
    ).toEqual(first.cola_esperada);

    const noon = advanceTo('12:00');
    expect(noon.cola.map(short)).toEqual(day.cola_esperada);
    const { eventos } = app.metrics(turnId);
    expect(eventos.recibidos).toBe(day.eventos_hasta_el_corte);
    expect(eventos.duplicados).toBe(day.duplicados_ignorados);
    expect(eventos.rechazados).toBe(day.rechazados.length);
    expect(
      alerts(noon, 'evento_rechazado')
        .map(({ mensaje }) => mensaje.split(':')[0])
        .sort(),
    ).toEqual(day.rechazados.toSorted());
  });

  test('al final del día hubo 11 avisos de saturación, también si llega como un solo lote', async () => {
    const expected = examples.dia_completo.alertas_saturacion_a_lo_largo_del_dia;
    const official = officialTurn();
    expect(official.advanceTo('19:00').reloj.eventos_por_reproducir).toBe(0);
    const { app, turnId, timers, log } = emptyTurn();
    const batch = app.receiveBatch(turnId, readFixture('eventos.jsonl'));
    await timers.advance(1_000);

    expect((await batch).recibidos).toBe(311);
    for (const entries of [official.log(), log()]) {
      expect(entries.filter(({ tipo }) => tipo === 'saturacion').map(({ hora }) => hora)).toEqual(
        expected,
      );
    }
  });
});

describe('qué eventos mueven el reloj', () => {
  test('uno aceptado lo adelanta y entrega antes lo pendiente de la jornada', () => {
    const { send, board } = officialTurn();
    const [receipt] = send(arrival('X-1', '07:00', 'PAC-X'));
    expect(receipt).toMatchObject({ resultado: 'aceptado', atrasado: false });
    const { reloj, eventos_recientes } = board();
    expect(reloj.hora).toBe(time('07:00'));
    expect(eventos_recientes[0]?.event_id).toBe('X-1');
    expect(311 - reloj.eventos_por_reproducir).toBeGreaterThan(20);
  });

  test('un repetido con otra hora no mueve reloj, escalamientos ni jornada, y se avisa el conflicto', () => {
    const { send, board, log } = officialTurn();
    send(arrival('EV-A', '08:00', 'PAC-X'), triage('EV-B', '08:00', 3, 'PAC-X'));
    const before = board();
    const [receipt] = send(arrival('EV-A', '23:00', 'PAC-X'));

    expect(receipt).toMatchObject({ resultado: 'duplicado', conflicto: true });
    const after = board();
    expect(after.reloj).toEqual(before.reloj);
    expect(after.cola).toEqual(before.cola);
    expect(alerts(after, 'evento_en_conflicto')).toMatchObject([
      { nivel: 3, paciente_id: 'PAC-X', vigente: true },
    ]);
    expect(log().at(-1)).toMatchObject({ tipo: 'evento_en_conflicto', paciente_id: 'PAC-X' });
  });

  test('uno rechazado con hora futura no lo mueve; si después se acepta, sí', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '08:00'));
    const [rejected] = send(discharge('ALTA', '23:00'));
    expect(rejected).toMatchObject({ resultado: 'rechazado', codigo_rechazo: 'sin_atencion' });
    expect(board().reloj.hora).toBe(time('08:00'));

    const [receipt] = send(careStart('INICIO', '08:10'));
    expect(receipt?.reconsiderados).toEqual(['ALTA']);
    expect(board().reloj.hora).toBe(time('23:00'));
    expect(board().eventos_recientes.find(({ event_id }) => event_id === 'ALTA')).toMatchObject({
      resultado: 'rechazado',
      vigente: { aceptado: true, codigo_rechazo: null },
    });
  });

  test('uno rechazado que se acepta al avanzar la jornada también lo mueve', () => {
    const { send, advanceTo, board } = officialTurn();
    // PAC-202 llega a las 06:05 en la jornada.
    expect(send(triage('X-1', '06:10', 3, 'PAC-202'))).toMatchObject([
      { resultado: 'rechazado', codigo_rechazo: 'sin_llegada' },
    ]);
    expect(advanceTo('06:05').reloj.hora).toBe(time('06:10'));
    expect(board().cola.map(({ paciente_id }) => paciente_id)).toContain('PAC-202');
  });

  test('la jornada puede contradecir al evento que adelantó el reloj: se rechaza y el avance queda', () => {
    const { send, board } = officialTurn();
    // PAC-201 llega a las 06:00 y tiene triage a las 06:12 en la jornada.
    const [receipt] = send(arrival('X-1', '06:30', 'PAC-201'));
    expect(receipt).toMatchObject({
      resultado: 'rechazado',
      codigo_rechazo: 'etapa_ya_registrada',
    });
    expect(board().reloj.hora).toBe(time('06:30'));
  });
});

describe('recibos', () => {
  test('reenviar un rechazado repite el rechazo vigente; una vez aceptado, ya no', () => {
    const { send } = emptyTurn();
    send(triage('T', '08:00', 2));
    expect(send(triage('T', '08:00', 2))).toMatchObject([
      { resultado: 'duplicado', codigo_rechazo: 'sin_llegada', conflicto: false },
    ]);
    send(arrival('L', '07:50'));
    expect(send(triage('T', '08:00', 2))).toMatchObject([
      { resultado: 'duplicado', codigo_rechazo: null, motivo: null },
    ]);
  });

  test('cada rechazo lleva su código, y el evento se muestra como no aceptado', () => {
    const { send, board } = emptyTurn();
    const receipts = send(
      triage('R1', '07:00', 3),
      arrival('L', '07:01'),
      careStart('R2', '07:02'),
      triage('T', '07:03', 3),
      discharge('R3', '07:04'),
      triage('R4', '07:05', 3),
      careStart('I', '07:06'),
      discharge('A', '07:07'),
      discharge('R5', '07:08'),
    );
    const codes = {
      R1: 'sin_llegada',
      R2: 'sin_triage',
      R3: 'sin_atencion',
      R4: 'etapa_ya_registrada',
      R5: 'episodio_cerrado',
    };
    const rejected = receipts.filter(({ resultado }) => resultado === 'rechazado');
    expect(
      Object.fromEntries(
        rejected.map(({ event_id, codigo_rechazo }) => [event_id, codigo_rechazo]),
      ),
    ).toEqual(codes);
    const shown = board().eventos_recientes.filter(({ vigente }) => !vigente.aceptado);
    expect(shown.map(({ event_id }) => event_id).sort()).toEqual(Object.keys(codes));
  });

  test('acepta el primer y el último minuto de la ventana, y ninguno más', () => {
    const { send, board } = emptyTurn({}, '20:00');
    const outcomes = send(
      arrival('A', '2026-12-15T19:59', 'PAC-A'),
      arrival('B', '2026-12-15T20:00', 'PAC-B'),
      arrival('D', '2026-12-17T20:01', 'PAC-D'),
    );
    expect(outcomes.map(({ codigo_rechazo }) => codigo_rechazo)).toEqual([
      'fuera_de_ventana',
      null,
      'fuera_de_ventana',
    ]);
    expect(board().reloj.hora).toBe(time('20:00'));
    expect(send(arrival('C', '2026-12-17T20:00', 'PAC-C'))).toMatchObject([
      { resultado: 'aceptado' },
    ]);
    expect(board().reloj).toMatchObject({ hora: time('2026-12-17T20:00'), estado: 'en_pausa' });
  });

  test('quien ya esperaba al empezar el turno entra a la cola', () => {
    const { send, board } = emptyTurn({}, '20:00');
    send(arrival('A', '19:30'), triage('B', '19:40', 3));
    expect(board().cola).toMatchObject([{ paciente_id: 'P', espera_min: 20 }]);
    expect(send(careStart('C', '20:30'))).toMatchObject([{ resultado: 'aceptado' }]);
    expect(board().cola).toEqual([]);
  });

  test('un cuerpo que no es un evento se rechaza y no queda registrado', () => {
    const { app, turnId, board } = emptyTurn();
    expect(errorCode(() => app.receive(turnId, { tipo: 'alta' }))).toBe('solicitud_invalida');
    expect(errorCode(() => app.receive(turnId, null))).toBe('solicitud_invalida');
    expect(board().eventos_recientes).toEqual([]);
  });
});

describe('eventos atrasados', () => {
  test('una visita anterior sin alta deja a la persona por aclarar; el alta la devuelve a la cola', () => {
    const { send, board } = emptyTurn();
    send(arrival('L2', '10:00'), triage('T2', '10:05', 2));
    const receipts = send(
      arrival('L1', '07:00'),
      triage('T1', '07:00', 4),
      careStart('I1', '07:30', 'P', 'BOX-1'),
    );
    expect(receipts.flatMap(({ invalidados }) => invalidados)).toEqual(['L2', 'T2']);
    const unresolved = board();
    expect(unresolved.cola).toEqual([]);
    expect(unresolved.por_aclarar).toEqual([
      {
        paciente_id: 'P',
        causa: 'falta_cierre',
        categoria: 2,
        desde: time('10:00'),
        eventos: ['L2', 'T2'],
        mensaje:
          'P volvió a llegar a las 10:00, con triage C2, pero figura en atención en BOX-1 desde las 07:30. Falta registrar su salida anterior.',
        visita: 'L1:0',
        hora_categoria: time('10:05'),
        origen: 'sistema',
      },
    ]);
    expect(alerts(unresolved, 'por_aclarar')).toMatchObject([{ nivel: 1, vigente: true }]);

    send(discharge('A1', '09:00'));
    expect(board()).toMatchObject({
      cola: [{ paciente_id: 'P', categoria_efectiva: 2 }],
      por_aclarar: [],
    });
    expect(alerts(board(), 'por_aclarar')).toEqual([]);
  });

  test('un triage atrasado que baja la categoría avisa con nivel 1', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '08:00'), triage('T2', '08:10', 2));
    expect(send(triage('T5', '08:05', 5))).toMatchObject([
      { resultado: 'aceptado', atrasado: true, invalidados: ['T2'] },
    ]);
    expect(alerts(board(), 'por_aclarar')).toMatchObject([
      {
        nivel: 1,
        mensaje:
          'P sigue como C5: el triage C2 de las 08:10 no cambió nada. Ve a verla: si empeoró, elige un box; si es otra persona, registra su llegada con otro código.',
      },
    ]);
  });

  test('un triage sin llegada, menos urgente, avisa con nivel 2', () => {
    const { send, board } = emptyTurn();
    send(triage('T', '06:30', 3));
    expect(alerts(board(), 'por_aclarar')).toMatchObject([
      {
        nivel: 2,
        mensaje:
          'P tiene triage C3 de las 06:30 y falta su llegada. Regístrala con hora 06:30 o anterior; si es posterior, hay que repetir el triage.',
      },
    ]);
  });

  test('corrige el hecho que dejó de valer y registra el que lo reemplaza', () => {
    const { send, advanceTo, log } = emptyTurn();
    send(arrival('L', '07:50'), triage('T3', '10:00', 3));
    advanceTo('12:01');
    send(triage('T4', '08:00', 4));

    const escalations = log().filter(({ tipo }) => tipo === 'escalamiento');
    expect(escalations.map(({ hora, estado_anterior }) => [hora, estado_anterior])).toEqual([
      [time('12:01'), 'C3'],
      [time('12:01'), 'C4'],
    ]);
    const correction = log().find(({ corrige }) => corrige === escalations[0]?.secuencia);
    expect(correction).toMatchObject({
      tipo: 'correccion',
      paciente_id: 'P',
      registrada_a_las: time('12:01'),
      detalle: 'Queda sin efecto: P escalada de C3 a C2: espera 121 min > 2 x 60 min',
    });
  });

  test('un hecho corregido que vuelve a valer se registra otra vez', () => {
    const { send, advanceTo, log, board } = emptyTurn();
    send(...waiting('P', '07:00', 2));
    advanceTo('07:30');
    send(arrival('L0', '06:10'), triage('T0', '06:10', 4), careStart('I0', '06:20'));
    expect(alerts(board(), 'tiempo_excedido')).toMatchObject([{ vigente: false }]);
    send(discharge('A0', '06:50'));

    expect(log().filter(({ tipo }) => tipo === 'tiempo_excedido')).toHaveLength(2);
    expect(alerts(board(), 'tiempo_excedido').map(({ vigente }) => vigente)).toEqual([true, false]);
  });

  test('como máximo un aviso de saturación por hora, aunque un atrasado cambie la hora', () => {
    const { board, log, send } = emptyTurn();
    for (const event of officialEvents()) {
      if (event.fecha_hora <= time('07:23') && event.event_id !== 'EV-0025') send(event);
    }
    const notices = () => log().filter(({ tipo }) => tipo.startsWith('saturacion'));
    expect(notices().map(({ tipo, hora }) => [tipo, hora])).toEqual([
      ['saturacion', time('07:22')],
    ]);
    // Su hora es 07:03: llega con 20 minutos de atraso.
    send(...officialEvents().filter(({ event_id }) => event_id === 'EV-0025'));

    expect(notices().map(({ tipo, hora }) => [tipo, hora])).toEqual([
      ['saturacion', time('07:22')],
      ['saturacion_sin_aviso', time('07:14')],
    ]);
    expect(alerts(board(), 'saturacion')).toMatchObject([{ hora: time('07:22'), vigente: true }]);
  });
});

test('consultar no registra nada ni cambia el tablero', () => {
  const { app, turnId, advanceTo, board, log } = officialTurn();
  advanceTo('10:00');
  const before = { board: board(), log: log() };
  app.queue(turnId, time('09:00'));
  app.queue(turnId, time('23:00'));
  app.metrics(turnId);
  app.patient(turnId, 'PAC-204');
  expect({ board: board(), log: log() }).toEqual(before);
});

test('una hora pasada muestra la cola de ese momento', () => {
  const { app, turnId, advanceTo } = officialTurn();
  const then = advanceTo('11:05').cola;
  advanceTo('15:00');
  expect(app.queue(turnId, time('11:05'))).toEqual({ corte: time('11:05'), cola: then });
  expect(app.queue(turnId).corte).toBe(time('15:00'));
  expect(errorCode(() => app.queue(turnId, '11:05'))).toBe('solicitud_invalida');
});

test('si no se puede guardar, nada cambia, nada se publica y el evento se puede repetir', () => {
  const faulty = faultyStore();
  const { app, turnId, board, log, send } = emptyTurn({ store: faulty.store });
  send(...waiting('P', '07:00'));
  const before = { board: board(), log: log() };
  const seen: number[] = [];
  app.subscribe(turnId, { board: ({ version }) => seen.push(version), ended: () => {} });

  for (const method of ['appendReceipt', 'appendLog', 'updateTurn'] as const) {
    faulty.fail(method);
    expect(() => send(arrival('L2', '08:00', 'Q'))).toThrow('Disco lleno.');
    faulty.fail(null);
    expect(app.queue(turnId).cola).toEqual(before.board.cola);
    expect(app.board(turnId).version).toBe(before.board.version);
    expect(log()).toEqual(before.log);
  }
  expect(seen).toEqual([before.board.version]);
  expect(send(arrival('L2', '08:00', 'Q'))).toMatchObject([{ resultado: 'aceptado' }]);
});

test('lo que se publica ya está guardado', () => {
  const { app, turnId, store, send } = emptyTurn();
  const saved: number[] = [];
  app.subscribe(turnId, {
    board: () => saved.push(store.receipts(turnId).length),
    ended: () => {},
  });
  send(arrival('L', '07:00'));
  expect(saved).toEqual([0, 1]);
});

test('un turno no ve ni cambia otro', () => {
  const one = emptyTurn();
  const two = shortcuts(
    one,
    one.app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno.turno_id,
  );
  const before = two.board();
  one.send(...waiting('P', '07:00'));
  one.app.requestBox(one.turnId, 'P');
  expect(two.board()).toEqual(before);
  expect(two.log()).toEqual([]);
  two.send(...waiting('P', '09:00', 1));
  expect(patients(one.board())).toEqual(['P']);
  expect(one.board().reloj.hora).toBe(time('07:00'));
});
