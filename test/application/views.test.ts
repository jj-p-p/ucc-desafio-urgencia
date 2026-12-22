import { describe, expect, test } from 'vitest';
import { percentile } from '../../src/application/metrics.ts';
import type { AlertType } from '../../src/contract.ts';
import {
  alerts,
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  officialTurn,
  time,
  triage,
  waiting,
} from './support.ts';

describe('tablero', () => {
  test('cada persona aparece en su lugar y el resumen las cuenta', () => {
    const { send, advanceTo } = emptyTurn();
    send(
      arrival('A', '07:10', 'SIN-TRIAGE-2'),
      arrival('B', '07:00', 'SIN-TRIAGE-1'),
      ...waiting('C1', '07:00', 1),
      ...waiting('C4', '07:00', 4),
      ...waiting('ATENDIDA', '07:00', 2),
      careStart('I', '07:05', 'ATENDIDA'),
      ...waiting('ALTA', '07:00', 2),
      careStart('J', '07:05', 'ALTA'),
      discharge('K', '07:10', 'ALTA'),
      triage('T', '07:00', 3, 'SIN-LLEGADA'),
    );
    const board = advanceTo('07:20');
    expect(board.esperando_triage).toEqual([
      {
        paciente_id: 'SIN-TRIAGE-1',
        hora_llegada: time('07:00'),
        espera_min: 20,
        visita: 'B:0',
        evento_anulable: null,
      },
      {
        paciente_id: 'SIN-TRIAGE-2',
        hora_llegada: time('07:10'),
        espera_min: 10,
        visita: 'A:0',
        evento_anulable: null,
      },
    ]);
    expect(board.cola[0]).toEqual({
      paciente_id: 'C1',
      categoria_efectiva: 1,
      escalada: false,
      motivo: null,
      posicion: 1,
      categoria_triage: 1,
      hora_triage: time('07:00'),
      espera_min: 20,
      objetivo_min: 0,
      excedido_min: 20,
      asignacion: null,
      visita: 'C1-llegada:0',
      evento_anulable: null,
      llamado: null,
      triage_corregido: null,
      paso_por_registrar: null,
    });
    expect(board.resumen).toEqual({
      esperando: 2,
      sin_triage: 2,
      salidas_por_confirmar: { total: 0, atrasadas: 0 },
      por_aclarar: 1,
      en_atencion: 1,
      excedidos: 1,
      pendientes_de_box: 0,
      por_categoria: [1, 2, 3, 4, 5].map((categoria) => ({
        categoria,
        esperando: Number(categoria === 1 || categoria === 4),
        excedidos: Number(categoria === 1),
      })),
      por_triage: expect.any(Array),
      saturacion: { esperando_c3: 0, umbral: 5, sobre_umbral: false },
    });
  });

  test('en triage van primero quienes llegaron antes, también si es su segunda visita', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '07:00', 4), careStart('I', '07:10'), discharge('A', '07:20'));
    send(arrival('L1', '08:00', 'Z'), arrival('L2', '08:00', 'M'), arrival('L3', '09:00'));
    // A igual hora vale el identificador, no el orden en que se recibieron.
    send(arrival('L4', '08:00', 'N'));
    const shown = board().esperando_triage.map(({ paciente_id }) => paciente_id);
    expect(shown).toEqual(['M', 'N', 'Z', 'P']);
    expect(board().resumen).toMatchObject({ en_atencion: 0, sin_triage: 4 });
  });

  test('una hora pasada no muestra el box de una visita posterior', () => {
    const { send, app, turnId } = emptyTurn();
    send(...waiting('P', '07:00', 4), careStart('I', '07:10'), discharge('A', '07:20'));
    send(arrival('L2', '08:00'), triage('T2', '08:00', 3));
    app.requestBox(turnId, 'P');
    expect(app.queue(turnId, time('07:05')).cola).toMatchObject([
      { paciente_id: 'P', asignacion: null },
    ]);
    expect(app.queue(turnId, undefined).cola).toMatchObject([
      { asignacion: { estado: 'solicitando' } },
    ]);
  });

  test('muestra los últimos 50 eventos, del más reciente al más antiguo', () => {
    const { send, board } = emptyTurn();
    for (let index = 1; index <= 51; index++) send(arrival(`L${index}`, '07:00', `P${index}`));
    const shown = board().eventos_recientes.map(({ event_id }) => event_id);
    expect(shown).toHaveLength(50);
    expect([shown[0], shown[49]]).toEqual(['L51', 'L2']);
  });

  test('cada evento se muestra con los mismos campos con que llegó', () => {
    const { send, board } = emptyTurn();
    const events = [
      arrival('L', '07:00'),
      triage('T', '07:01', 4),
      careStart('I', '07:02', 'P', 'BOX-2'),
      { event_id: 'H', paciente_id: 'P', tipo: 'hospitalizacion', fecha_hora: time('07:03') },
      arrival('L2', '07:04'),
      triage('T2', '07:04', 4),
      careStart('I2', '07:05'),
      discharge('A2', '07:06'),
    ] as const;
    send(...events);
    const shown = board().eventos_recientes.map(({ evento }) => evento);
    expect(shown.reverse()).toEqual(events);
  });
});

describe('avisos', () => {
  test('el exceso de C1 es de nivel 1 y deja de estar vigente al empezar la atención', () => {
    const { send, advanceTo, board } = emptyTurn();
    send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 2));
    advanceTo('07:11');
    expect(alerts(board(), 'tiempo_excedido').map(({ nivel, hora }) => [nivel, hora])).toEqual([
      [1, time('07:01')],
      [2, time('07:11')],
    ]);
    send(careStart('I', '07:12'));
    expect(alerts(board(), 'tiempo_excedido')).toMatchObject([
      { paciente_id: 'P', vigente: false },
      { paciente_id: 'Q', vigente: true },
    ]);
  });

  test('un escalamiento es de nivel 3 y cuenta el cruce, no la espera actual', () => {
    const { send, advanceTo, board } = emptyTurn();
    send(...waiting('P', '07:00', 3));
    advanceTo('10:00');
    expect(alerts(board(), 'escalamiento')).toMatchObject([
      {
        nivel: 3,
        hora: time('09:01'),
        mensaje: 'P escalada de C3 a C2: espera 121 min > 2 x 60 min',
        vigente: true,
      },
    ]);
    expect(board().cola[0]?.motivo).toBe('escalada de C3 a C2: espera 180 min > 2 x 60 min');
    send(careStart('I', '10:01'));
    expect(alerts(board(), 'escalamiento')).toMatchObject([{ vigente: false }]);
  });

  test('la saturación sigue vigente solo mientras se supere el umbral', () => {
    const { send, board } = emptyTurn();
    for (const name of ['A', 'B', 'C', 'D']) send(...waiting(name, '07:00'));
    expect(alerts(board(), 'saturacion')).toEqual([]);
    send(...waiting('E', '07:00'));
    expect(alerts(board(), 'saturacion')).toMatchObject([
      { nivel: 2, vigente: true, mensaje: 'Había 5 personas en C3. El umbral es 5.' },
    ]);
    expect(board().resumen.saturacion).toMatchObject({ esperando_c3: 5, sobre_umbral: true });
    send(careStart('I', '07:01', 'A'));
    expect(board().resumen.saturacion).toMatchObject({ esperando_c3: 4, sobre_umbral: false });
    expect(alerts(board(), 'saturacion')).toMatchObject([{ vigente: false }]);
  });

  test('un rechazo es de nivel 3 y pierde vigencia si el evento se acepta después', () => {
    const { send, board } = emptyTurn();
    send(triage('T', '07:05', 5));
    expect(alerts(board(), 'evento_rechazado')).toMatchObject([
      { nivel: 3, vigente: true, mensaje: expect.stringContaining('T: No se registró') },
    ]);
    send(arrival('L', '07:00'));
    expect(alerts(board(), 'evento_rechazado')).toMatchObject([{ vigente: false }]);
  });

  test('muestra todos los vigentes y solo los 50 más recientes sin vigencia, por nivel', () => {
    const { send, advanceTo } = emptyTurn();
    for (let index = 1; index <= 60; index++) {
      send(...waiting(`P${index}`, '07:00', index === 1 ? 1 : 2));
    }
    advanceTo('07:20');
    for (let index = 1; index <= 55; index++) send(careStart(`I${index}`, '07:21', `P${index}`));
    const { alertas } = advanceTo('07:22');
    expect(alertas).toHaveLength(55);
    expect(new Set(alertas.map(({ alerta_id }) => alerta_id)).size).toBe(55);
    // Los cinco vigentes son de nivel 2 y van antes que los demás de su nivel.
    expect(alertas.slice(0, 6).map(({ vigente }) => vigente)).toEqual([
      ...Array(5).fill(true),
      false,
    ]);
    // El de C1 es el más antiguo sin vigencia: ya no cabe.
    expect(alertas.some(({ nivel }) => nivel === 1)).toBe(false);
  });

  test('de varios avisos de saturación solo el último sigue vigente', () => {
    const { advanceTo } = officialTurn();
    const { alertas, resumen } = advanceTo('12:00');
    expect(resumen.saturacion.sobre_umbral).toBe(true);
    const notices = alertas.filter(({ tipo }) => tipo === 'saturacion');
    expect(notices.map(({ vigente }) => vigente)).toEqual([
      true,
      ...Array(notices.length - 1).fill(false),
    ]);
    expect(notices.length).toBeGreaterThan(1);
  });

  test('el aviso de saturación más nuevo reemplaza al anterior aunque cambie la cuenta', () => {
    const { send, board } = emptyTurn();
    for (const name of ['A', 'B', 'C', 'D', 'E']) send(...waiting(name, '07:00'));
    send(...waiting('F', '07:30'), arrival('X', '08:00', 'X'));
    expect(alerts(board(), 'saturacion')).toMatchObject([
      { vigente: true, mensaje: 'Había 6 personas en C3. El umbral es 5.' },
      { vigente: false, mensaje: 'Había 5 personas en C3. El umbral es 5.' },
    ]);
  });

  test('el exceso de una visita anterior no sigue vigente en la siguiente', () => {
    const { send, advanceTo, board } = emptyTurn();
    send(...waiting('P', '07:00', 2));
    advanceTo('07:20');
    send(careStart('I', '07:20'), discharge('A', '07:30'), arrival('L2', '08:00'));
    send(triage('T2', '08:00', 2));
    expect(alerts(board(), 'tiempo_excedido')).toMatchObject([{ vigente: false }]);
    advanceTo('08:11');
    expect(alerts(board(), 'tiempo_excedido').map(({ vigente }) => vigente)).toEqual([true, false]);
  });

  test('por aclarar es de nivel 1 solo si se sabe que es urgente, y cambia de aviso si cambia la urgencia', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '2062-12-16T07:00', 'X'), triage('T1', '07:00', 4, 'Y'));
    const unresolved = () =>
      Object.fromEntries(
        alerts(board(), 'por_aclarar').map(({ paciente_id, nivel, alerta_id }) => [
          paciente_id,
          { nivel, alerta_id },
        ]),
      );
    const before = unresolved();
    expect(before).toMatchObject({ X: { nivel: 2 }, Y: { nivel: 2 } });
    expect(before.X?.alerta_id).not.toBe(before.Y?.alerta_id);
    send(triage('T2', '07:01', 2, 'Y'));
    const after = unresolved();
    expect(after.X).toEqual(before.X);
    expect(after.Y?.nivel).toBe(1);
    expect(after.Y?.alerta_id).not.toBe(before.Y?.alerta_id);
  });

  test('dentro de cada nivel siguen la cola: quien sigue va primero, no el aviso más nuevo', async () => {
    const { send, advanceTo, app, turnId, timers, beds } = emptyTurn();
    beds.reply = () => 503;
    for (const category of [1, 2, 3, 4, 5] as const) {
      send(...waiting(`C${category}`, '07:00', category));
      app.requestBox(turnId, `C${category}`);
      await timers.advance(1_000);
    }
    // Volvió durante una atención sin cierre: pidió box y ya no está en la cola.
    send(...waiting('X', '07:00', 1));
    app.requestBox(turnId, 'X');
    await timers.advance(1_000);
    send(arrival('L0', '06:00', 'X'), triage('T0', '06:00', 4, 'X'), careStart('I0', '06:10', 'X'));

    const board = advanceTo('12:00');
    const queued = ['C1', 'C2', 'C3', 'C4', 'C5'];
    expect(board.cola.map(({ paciente_id }) => paciente_id)).toEqual(queued);
    const named = (type: AlertType) => alerts(board, type).map(({ paciente_id }) => paciente_id);
    expect(named('pendiente_de_box')).toEqual([...queued, 'X']);
    expect(named('tiempo_excedido')).toEqual(queued);
    expect(board.alertas[0]).toMatchObject({ tipo: 'por_aclarar', paciente_id: 'X', nivel: 1 });
  });

  test('un conflicto que se repite es el mismo aviso; con otra persona no es un aviso', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '07:00'), arrival('L', '08:00'), arrival('L', '08:00'));
    send(arrival('L', '07:00', 'Q'));
    const message =
      'L llegó otra vez con otros datos de P. Se conserva lo primero: revisa cuál es correcto.';
    expect(
      alerts(board(), 'evento_en_conflicto').map(({ mensaje, vigente }) => [mensaje, vigente]),
    ).toEqual([
      [message, true],
      [message, false],
    ]);
    // Q no quedó registrada: es una persona por aclarar, no un dato distinto.
    expect(board().por_aclarar).toMatchObject([
      { paciente_id: 'Q', causa: 'evento_no_registrado' },
    ]);
  });

  test('van de más a menos urgente', () => {
    const { send, advanceTo } = emptyTurn();
    send(triage('T', '07:00', 5, 'X'), ...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 2));
    const levels = advanceTo('07:15').alertas.map(({ tipo, nivel }) => [tipo, nivel]);
    expect(levels).toEqual([
      ['tiempo_excedido', 1],
      ['por_aclarar', 2],
      ['tiempo_excedido', 2],
      ['evento_rechazado', 3],
    ]);
  });
});

describe('persona', () => {
  test('muestra sus visitas y su historial completo', () => {
    const { send, advanceTo, app, turnId } = emptyTurn();
    send(...waiting('P', '07:00', 3));
    advanceTo('09:30');
    send(careStart('I', '09:30', 'P', 'BOX-2'), discharge('A', '10:00'), arrival('L2', '11:00'));
    const patient = app.patient(turnId, 'P');
    expect(patient.episodios).toEqual([
      {
        episodio: 1,
        etapa: 'alta',
        hora_llegada: time('07:00'),
        hora_triage: time('07:00'),
        categoria_triage: 3,
        categoria_efectiva: 2,
        hora_escalamiento: time('09:01'),
        hora_atencion: time('09:30'),
        box: 'BOX-2',
        hora_cierre: time('10:00'),
        visita: 'P-llegada:0',
      },
      {
        episodio: 2,
        etapa: 'esperando_triage',
        hora_llegada: time('11:00'),
        hora_triage: null,
        categoria_triage: null,
        categoria_efectiva: null,
        hora_escalamiento: null,
        hora_atencion: null,
        box: null,
        hora_cierre: null,
        visita: 'L2:0',
      },
    ]);
    expect(patient.historial.map(({ tipo, estado_nuevo }) => [tipo, estado_nuevo])).toEqual([
      ['cambio_de_estado', 'esperando_triage'],
      ['cambio_de_estado', 'en_cola'],
      ['tiempo_excedido', null],
      ['escalamiento', 'C2'],
      ['cambio_de_estado', 'en_atencion'],
      ['cambio_de_estado', 'alta'],
      ['cambio_de_estado', 'esperando_triage'],
    ]);
  });

  test('quien solo tiene eventos rechazados también se puede consultar', () => {
    const { send, app, turnId } = emptyTurn();
    send(triage('T', '07:00', 3));
    expect(app.patient(turnId, 'P')).toMatchObject({ episodios: [], historial: [{}] });
    expect(errorCode(() => app.patient(turnId, 'Q'))).toBe('paciente_no_encontrado');
  });
});

describe('por aclarar', () => {
  test('una hora fuera del turno se muestra con su fecha', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '2062-12-16T07:00'));
    expect(board().por_aclarar).toMatchObject([
      {
        causa: 'fuera_de_ventana',
        mensaje:
          'No se registró la llegada de P: la hora 07:00 del 16-12 queda fuera de este turno. Regístralo otra vez con la hora correcta.',
      },
    ]);
  });

  test('dos personas con el mismo código: dice qué llegada no se registró y de quién puede ser', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '08:00', 3), arrival('L2', '08:05'), triage('T2', '08:09', 5));
    expect(board().por_aclarar).toMatchObject([
      {
        causa: 'codigo_repetido',
        categoria: 5,
        desde: time('08:05'),
        hora_categoria: time('08:09'),
        origen: 'sistema',
        mensaje:
          'No se registró otra llegada de P, a las 08:05, con triage C5. Si es otra persona, regístrala con otro código y las mismas horas.',
      },
    ]);
  });

  test('un triage urgente que no cuenta avisa con nivel 1 y pide repetirlo', () => {
    const { send, board } = emptyTurn();
    send(triage('T0', '07:55', 2), triage('T', '08:00', 1), arrival('L', '08:05'));
    expect(board().por_aclarar).toMatchObject([
      {
        causa: 'triage_sin_vigencia',
        categoria: 1,
        desde: time('07:55'),
        hora_categoria: time('08:00'),
        mensaje:
          'P ya llegó, pero no está en la cola: no se registró su triage C1 de las 08:00. Regístralo otra vez.',
      },
    ]);
    expect(alerts(board(), 'por_aclarar')).toMatchObject([{ nivel: 1, vigente: true }]);
    expect(board().esperando_triage).toMatchObject([{ paciente_id: 'P' }]);
  });

  test('el aviso habla solo de los eventos de esa persona', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '07:00', 'OTRA'), triage('T', '07:05', 3));
    expect(board().por_aclarar).toMatchObject([
      { mensaje: expect.stringMatching(/^P tiene triage C3 de las 07:05 y falta su llegada/) },
    ]);
  });

  test('quien volvió durante una atención ya cerrada sigue a la vista', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '07:00', 4), careStart('I', '07:10'));
    send(arrival('L2', '08:00'), triage('T2', '08:05', 2), discharge('A', '08:30'));
    expect(board().por_aclarar).toMatchObject([
      {
        causa: 'falta_llegada',
        eventos: ['L2', 'T2'],
        mensaje:
          'P volvió a las 08:00 con triage C2, pero su salida anterior está registrada a las 08:30. Si salió antes de volver, registra esa salida con su hora real: su llegada y su triage quedarán registrados.',
      },
    ]);
  });
});

describe('bitácora', () => {
  test('se recorre por páginas sin saltos ni repeticiones', () => {
    const { send, app, turnId } = emptyTurn();
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
    const first = app.log(turnId, 0, 3);
    expect(first.entradas.map(({ secuencia }) => secuencia)).toEqual([1, 2, 3]);
    expect(first.siguiente).toBe(3);
    const last = app.log(turnId, 3, 1);
    expect(last.entradas.map(({ secuencia }) => secuencia)).toEqual([4]);
    expect(last.siguiente).toBeNull();
    expect(app.log(turnId, 4, 200)).toEqual({ entradas: [], siguiente: null });
  });

  test('desde la más nueva, tampoco, aunque lleguen otras entre una página y la siguiente', () => {
    const { send, app, turnId, log } = emptyTurn();
    send(...waiting('P', '07:00'), ...waiting('Q', '07:00'), ...waiting('R', '07:00'));
    const all = log();
    const seen = [];
    let next: number | null = null;
    do {
      const page = app.newestLog(turnId, next, 4);
      seen.push(...page.entradas);
      next = page.siguiente;
      send(arrival(`OTRA-${next}`, '07:00', `X-${next}`));
    } while (next !== null);
    expect(all).toHaveLength(6);
    expect(seen).toEqual(all.toReversed());
    expect(app.newestLog(turnId, 1, 4)).toEqual({ entradas: [], siguiente: null });
  });

  test.each([
    [-1, 10],
    [0.5, 10],
    [Number.NaN, 10],
    [0, 0],
    [0, 201],
    [0, Number.NaN],
  ])('rechaza desde=%d y limite=%d', (after, limit) => {
    const { app, turnId } = emptyTurn();
    expect(errorCode(() => app.log(turnId, after, limit))).toBe('solicitud_invalida');
    expect(errorCode(() => app.newestLog(turnId, after, limit))).toBe('solicitud_invalida');
  });

  test('distingue cuándo ocurrió algo de cuándo se registró', () => {
    const { send, log } = emptyTurn();
    send(...waiting('P', '09:00'), arrival('L', '07:00', 'Q'));
    expect(log().at(-1)).toMatchObject({
      hora: time('07:00'),
      registrada_a_las: time('09:00'),
      registrada_en: '2026-12-22T14:00:00.000Z',
    });
  });
});

describe('métricas', () => {
  test('resume las esperas por categoría de triage', () => {
    const { send, app, turnId } = emptyTurn();
    for (const [name, minute] of [
      ['A', '05'],
      ['B', '10'],
      ['C', '11'],
      ['D', '40'],
      ['I', '09'],
    ] as const) {
      send(...waiting(name, '07:00', 2), careStart(`I-${name}`, `07:${minute}`, name));
    }
    send(...waiting('E', '07:00', 2), ...waiting('F', '07:45', 2), ...waiting('G', '07:00', 4));
    send(...waiting('H', '07:50', 2));
    const { esperas, hora } = app.metrics(turnId);
    expect(hora).toBe(time('07:50'));
    expect(esperas[1]).toEqual({
      categoria: 2,
      esperando: 3,
      excedidos_esperando: 1,
      atendidos: 5,
      atendidos_fuera_de_objetivo: 2,
      espera_mediana_min: 10,
      espera_p90_min: 40,
    });
    expect(esperas[0]).toMatchObject({ atendidos: 0, espera_mediana_min: null });
  });

  test('cuenta recepciones, atrasos y conflictos; un repetido no es un atraso', () => {
    const { send, app, turnId } = emptyTurn();
    send(
      ...waiting('P', '09:00'),
      arrival('L', '07:00', 'Q'),
      arrival('L', '07:00', 'Q'),
      arrival('L', '07:30', 'Q'),
      triage('T', '07:00', 3, 'R'),
    );
    expect(app.metrics(turnId).eventos).toEqual({
      recibidos: 6,
      aceptados: 3,
      duplicados: 2,
      rechazados: 1,
      atrasados: 2,
      en_conflicto: 1,
      anulados: 0,
    });
  });

  test('cuenta los escalamientos y los avisos de saturación de la jornada', () => {
    const { advanceTo, app, turnId, log } = officialTurn();
    advanceTo('19:00');
    const metrics = app.metrics(turnId);
    expect(metrics.alertas_saturacion).toBe(11);
    expect(metrics.escalamientos).toBe(log().filter(({ tipo }) => tipo === 'escalamiento').length);
  });

  test('el percentil es siempre un valor que ocurrió', () => {
    const values = [40, 10, 30, 20];
    expect([50, 90, 95, 100].map((percent) => percentile(values, percent))).toEqual([
      20, 40, 40, 40,
    ]);
    expect(percentile([], 50)).toBeNull();
  });
});
