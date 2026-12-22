import { describe, expect, test } from 'vitest';
import {
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  faultyStore,
  patients,
  startService,
  time,
  triage,
  waiting,
} from './support.ts';

/** Turno en pausa a las 08:00. */
function openTurn(options: Parameters<typeof emptyTurn>[0] = {}) {
  const turn = emptyTurn(options);
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.advanceTo('08:00');
  return turn;
}

/** Lo que responde una orden que no se puede hacer, tras comprobar que no cambió nada. */
function refusalOf(turn: ReturnType<typeof openTurn>, order: () => unknown) {
  const { version } = turn.board();
  let message = 'se aceptó';
  try {
    order();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(turn.board().version).toBe(version);
  return [errorCode(order), message];
}

describe('llegada', () => {
  test('queda a la hora del turno, esperando triage, con un código del tablero', () => {
    const turn = openTurn();
    expect(turn.arrive('PAC-1')).toEqual({
      isNew: true,
      response: {
        episodio: expect.objectContaining({
          episodio: 1,
          etapa: 'esperando_triage',
          hora_llegada: time('08:00'),
          visita: 'tablero-orden-1-1:0',
        }),
        evento_anulable: 'tablero-orden-1-1',
      },
    });
    expect(turn.board()).toMatchObject({
      esperando_triage: [{ paciente_id: 'PAC-1', hora_llegada: time('08:00') }],
      eventos_recientes: [{ event_id: 'tablero-orden-1-1', origen: 'tablero' }],
    });
  });

  test('repetida mientras espera triage no registra otra; con otra hora no es lo mismo', () => {
    const turn = openTurn();
    turn.arrive();
    const { version } = turn.board();
    turn.advanceTo('08:10');
    expect(turn.arrive().isNew).toBe(false);
    expect(turn.arrive('p').isNew).toBe(false);
    expect(turn.arrive('P', { hora: time('08:00') }).isNew).toBe(false);
    expect(turn.board().version).toBe(version + 1);
    expect(refusalOf(turn, () => turn.arrive('P', { hora: time('08:05') }))).toEqual([
      'estado_no_permite',
      'No se registró la llegada de P: ya figura desde las 08:00. Si es otra persona, usa otro código.',
    ]);
  });

  test('en la cola o en atención dice desde cuándo figura; ya fuera, es otra visita', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'));
    const message =
      'No se registró la llegada de P: ya figura desde las 07:00. Si es otra persona, usa otro código.';
    expect(refusalOf(turn, () => turn.arrive())).toEqual(['estado_no_permite', message]);
    turn.send(careStart('I', '07:10'));
    expect(refusalOf(turn, () => turn.arrive())).toEqual(['estado_no_permite', message]);
    turn.send(discharge('A', '07:20'));
    expect(turn.arrive()).toMatchObject({ isNew: true, response: { episodio: { episodio: 2 } } });
  });

  test('un código escrito en minúsculas es el de quien ya está; uno nuevo queda en mayúsculas', () => {
    const turn = openTurn();
    turn.send(
      ...waiting('Pac-a', '07:00'),
      careStart('I', '07:10', 'Pac-a'),
      discharge('A', '07:20', 'Pac-a'),
    );
    turn.arrive('PAC-A');
    turn.arrive(' pac-b ');
    expect(turn.board().esperando_triage.map(({ paciente_id }) => paciente_id)).toEqual([
      'PAC-B',
      'Pac-a',
    ]);
  });

  test('con hora pasada completa lo que faltaba, y la espera cuenta desde su triage', () => {
    const turn = openTurn();
    turn.send(triage('T', '07:15', 2));
    expect(turn.board().por_aclarar).toHaveLength(1);
    expect(turn.arrive('P', { hora: time('07:10') }).response.episodio).toMatchObject({
      etapa: 'en_cola',
      hora_triage: time('07:15'),
    });
    expect(turn.board()).toMatchObject({ cola: [{ espera_min: 45 }], por_aclarar: [] });
  });

  test('una hora que todavía no llega, un código o una hora mal escritos se rechazan', () => {
    const turn = openTurn();
    expect(refusalOf(turn, () => turn.arrive('P', { hora: time('08:01') }))).toEqual([
      'solicitud_invalida',
      'No se registró la llegada de P: la hora enviada, 08:01, es posterior a la del turno, 08:00. Revisa la hora y regístralo otra vez.',
    ]);
    expect(errorCode(() => turn.arrive('P', { hora: '08:00' }))).toBe('solicitud_invalida');
    expect(errorCode(() => turn.arrive('PAC 1'))).toBe('solicitud_invalida');
    expect(errorCode(() => turn.app.registerArrival(turn.turnId, 'P', null))).toBe(
      'solicitud_invalida',
    );
  });

  test('no desplaza una visita que ya figura', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'), careStart('I', '07:10'), discharge('A', '07:20'));
    expect(refusalOf(turn, () => turn.arrive('P', { hora: time('06:30') }))).toEqual([
      'estado_no_permite',
      'No se registró la llegada de P a las 06:30: lo último que figura es de las 07:20. P ya salió a las 07:20. Revisa la hora o corrige primero ese registro.',
    ]);
    expect(turn.arrive('P', { hora: time('07:20') }).isNew).toBe(true);
  });
});

describe('triage', () => {
  test('pone a la persona en la cola a la hora del turno', () => {
    const turn = openTurn();
    turn.arrive();
    turn.advanceTo('08:04');
    expect(turn.classify(2)).toMatchObject({
      isNew: true,
      response: {
        episodio: { etapa: 'en_cola', categoria_triage: 2, hora_triage: time('08:04') },
      },
    });
    expect(patients(turn.board())).toEqual(['P']);
  });

  test('repetir la misma categoría responde que ya estaba, también después de pasar a un box', () => {
    const turn = openTurn();
    turn.arrive();
    const visita = turn.visitOf();
    turn.classify(3);
    turn.advanceTo('08:10');
    expect(turn.classify(3).isNew).toBe(false);
    expect(turn.classify(3, { hora: time('08:00') }).isNew).toBe(false);
    turn.send(careStart('I', '08:10'));
    expect(turn.classify(3, { visita }).isNew).toBe(false);
  });

  test('otra categoría u otra hora no cambia nada y dice qué hacer', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00', 3));
    const message =
      'P ya tiene triage C3. No se cambió nada. Si empeoró o se anotó mal, usa Cambiar categoría.';
    expect(refusalOf(turn, () => turn.classify(1))).toEqual(['estado_no_permite', message]);
    expect(refusalOf(turn, () => turn.classify(3, { hora: time('07:30') }))).toEqual([
      'estado_no_permite',
      message,
    ]);
    turn.send(careStart('I', '07:10', 'P', 'BOX-4'));
    expect(refusalOf(turn, () => turn.classify(1))).toEqual([
      'estado_no_permite',
      'No se registró el triage C1 de P: está en atención. Avisa al equipo de BOX-4.',
    ]);
    turn.send(discharge('A', '07:20'));
    expect(refusalOf(turn, () => turn.classify(1))).toEqual([
      'estado_no_permite',
      'No se registró el triage C1 de P: ya salió a las 07:20. Si volvió, registra su llegada.',
    ]);
  });

  test('anterior a su llegada no se registra', () => {
    const turn = openTurn();
    turn.arrive();
    expect(refusalOf(turn, () => turn.classify(2, { hora: time('07:59') }))).toEqual([
      'estado_no_permite',
      'No se registró el triage C2 de P a las 07:59: lo último que figura es de las 08:00. P espera triage. Revisa la hora o corrige primero ese registro.',
    ]);
  });

  test('para una visita que ya no es la vigente no se registra', () => {
    const turn = openTurn();
    turn.arrive();
    const stale = [
      'estado_no_permite',
      'No se registró nada: los datos de P cambiaron. P espera triage.',
    ];
    expect(refusalOf(turn, () => turn.classify(2, { visita: 'EV-otra:0' }))).toEqual(stale);
    // La misma llegada con una marca de otro momento.
    const visita = turn.visitOf().replace(/:0$/, ':1');
    expect(refusalOf(turn, () => turn.classify(2, { visita }))).toEqual(stale);
  });

  test('sin visita, sin categoría válida o de alguien desconocido', () => {
    const turn = openTurn();
    turn.arrive();
    const { app, turnId, visitOf } = turn;
    expect(errorCode(() => app.registerTriage(turnId, 'P', { categoria: 2 }))).toBe(
      'solicitud_invalida',
    );
    expect(errorCode(() => app.registerTriage(turnId, 'P', { visita: visitOf() }))).toBe(
      'solicitud_invalida',
    );
    expect(errorCode(() => turn.classify(2, { categoria: 6 }))).toBe('solicitud_invalida');
    expect(
      refusalOf(turn, () => app.registerTriage(turnId, 'NADIE', { visita: 'x:0', categoria: 2 })),
    ).toEqual([
      'paciente_no_encontrado',
      'No se registró nada. NADIE no figura en este turno. Revisa el código; si llegó, registra su llegada.',
    ]);
  });
});

describe('atención', () => {
  test('pasa a un box con o sin box pedido, a la hora del turno', async () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'), ...waiting('Q', '07:01'));
    turn.app.requestBox(turn.turnId, 'Q');
    await turn.timers.advance(0);
    expect(turn.passTo('box 4')).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_atencion', box: 'BOX-4', hora_atencion: time('08:00') } },
    });
    turn.passTo('BOX-1', {}, 'Q');
    expect(turn.board()).toMatchObject({ cola: [], resumen: { en_atencion: 2 } });
    expect(turn.app.patient(turn.turnId, 'Q').asignaciones).toMatchObject([{ estado: 'cerrada' }]);
  });

  test('repetida en el mismo box ya estaba, también tras su salida; tres a la vez pasan una vez', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'));
    const visita = turn.visitOf();
    const results = [1, 2, 3].map(() => turn.passTo('BOX-4', { visita }).isNew);
    expect(results).toEqual([true, false, false]);
    turn.advanceTo('08:10');
    expect(turn.passTo('box-4', { visita, hora: time('08:00') }).isNew).toBe(false);
    turn.leave();
    expect(turn.passTo('BOX-4', { visita }).isNew).toBe(false);
    expect(refusalOf(turn, () => turn.passTo('BOX-5', { visita }))).toEqual([
      'estado_no_permite',
      'No se registró el paso a BOX-5 de P: ya salió a las 08:10. Si volvió, registra su llegada.',
    ]);
  });

  test('a otro box o con otra hora no cambia nada', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'));
    turn.passTo('BOX-4');
    turn.advanceTo('08:10');
    const refused = 'P ya pasó a BOX-4 a las 08:00. No se cambió nada.';
    expect(refusalOf(turn, () => turn.passTo('BOX-5'))).toEqual([
      'estado_no_permite',
      `${refused} Si el box es otro, usa Corregir.`,
    ]);
    expect(refusalOf(turn, () => turn.passTo('BOX-4', { hora: time('08:05') }))).toEqual([
      'estado_no_permite',
      `${refused} Si la hora está mal, anula ese paso y regístralo con la correcta.`,
    ]);
    // Lo que informó otro sistema no se corrige aquí.
    turn.send(...waiting('Q', '07:00'), careStart('I', '08:00', 'Q', 'BOX-4'));
    expect(refusalOf(turn, () => turn.passTo('BOX-5', {}, 'Q'))[1]).toBe(
      'Q ya pasó a BOX-4 a las 08:00. No se cambió nada.',
    );
  });

  test('sin triage o con hora anterior a él no se registra', () => {
    const turn = openTurn();
    turn.arrive();
    expect(refusalOf(turn, () => turn.passTo('BOX-4'))).toEqual([
      'estado_no_permite',
      'No se registró el paso a BOX-4 de P: todavía no tiene triage. Registra primero su triage.',
    ]);
    turn.classify(2);
    expect(refusalOf(turn, () => turn.passTo('BOX-4', { hora: time('07:50') }))).toEqual([
      'estado_no_permite',
      'No se registró el paso a BOX-4 de P a las 07:50: lo último que figura es de las 08:00. P está en la cola. Revisa la hora o corrige primero ese registro.',
    ]);
    expect(errorCode(() => turn.passTo('BOX 4 / 5'))).toBe('solicitud_invalida');
    expect(errorCode(() => turn.app.startCare(turn.turnId, 'P', { visita: turn.visitOf() }))).toBe(
      'solicitud_invalida',
    );
  });

  /** DENTRO figura en BOX-2 desde las 07:10; P y Q esperan. */
  function busyBox(category: 1 | 2 | 3 = 3) {
    const turn = openTurn();
    turn.send(...waiting('DENTRO', '07:00'), careStart('I', '07:10', 'DENTRO', 'box-2'));
    turn.send(...waiting('P', '07:20', category), ...waiting('Q', '07:30'));
    return turn;
  }
  const inUse = (advice: string) => [
    'estado_no_permite',
    `No se registró el paso a BOX-2 de P: ahí está DENTRO desde las 07:10. ${advice}`,
  ];

  test('a un box donde alguien sigue en atención no se pasa a otra persona, y dice quién está', () => {
    const turn = busyBox();
    const refused = inUse('Si ya salió, registra primero su salida. Si no, elige otro box.');
    expect(refusalOf(turn, () => turn.passTo('BOX-2'))).toEqual(refused);
    // Con una hora pasada también quedarían los dos ahora.
    expect(refusalOf(turn, () => turn.passTo('BOX-2', { hora: time('07:40') }))).toEqual(refused);
    turn.leave('alta', {}, 'DENTRO');
    expect(turn.passTo('BOX-2').isNew).toBe(true);
    // Dos pantallas a la vez: gana la primera.
    expect(errorCode(() => turn.passTo('BOX-2', {}, 'Q'))).toBe('estado_no_permite');
    expect(turn.passTo('BOX-2').isNew).toBe(false);
  });

  test('corregir hacia un box en uso tampoco cambia nada; dentro del propio sí', () => {
    const turn = busyBox();
    const corrige = turn.passTo('BOX-4').response.evento_anulable;
    turn.passTo('BOX-5', {}, 'Q');
    expect(refusalOf(turn, () => turn.passTo('BOX-2', { corrige }))).toEqual(
      inUse('Si ya salió, registra primero su salida. Si no, elige otro box.'),
    );
    expect(turn.board().cola).toEqual([]);
    expect(turn.passTo('BOX-6', { corrige }).response.episodio?.box).toBe('BOX-6');
  });

  test('solo una C1 puede compartir, y si lo pide', () => {
    const turn = busyBox(1);
    turn.send(...waiting('C1', '07:30', 1));
    expect(refusalOf(turn, () => turn.passTo('BOX-2'))).toEqual(
      inUse('Si ya salió, registra primero su salida. Si no hay otro box, puedes compartirlo.'),
    );
    expect(turn.passTo('BOX-2', { compartir: true }).isNew).toBe(true);
    expect(refusalOf(turn, () => turn.passTo('BOX-2', {}, 'C1'))).toEqual([
      'estado_no_permite',
      'No se registró el paso a BOX-2 de C1: ahí están DENTRO desde las 07:10 y P desde las 08:00. Si ya salieron, registra primero su salida. Si no hay otro box, puedes compartirlo.',
    ]);
    expect(() => turn.passTo('BOX-3', { compartir: true }, 'Q')).toThrow(
      expect.objectContaining({
        code: 'solicitud_invalida',
        details: ['compartir: solo una persona con triage C1 puede compartir un box'],
      }),
    );
    for (const compartir of [false, 'si', null]) {
      expect(errorCode(() => turn.passTo('BOX-3', { compartir }, 'C1'))).toBe('solicitud_invalida');
    }
    // Quien se escaló a C1 por su espera sigue con triage C2.
    turn.send(...waiting('C2', '06:00', 2));
    expect(errorCode(() => turn.passTo('BOX-2', { compartir: true }, 'C2'))).toBe(
      'solicitud_invalida',
    );
  });

  test('lo que informa otro sistema y lo que se deshace pueden dejar a dos en un box', () => {
    const turn = busyBox();
    const [receipt] = turn.send(careStart('I2', '08:00', 'Q', 'BOX-2'));
    expect(receipt?.resultado).toBe('aceptado');
    turn.leave('alta', {}, 'DENTRO');
    const exit = turn.app.patient(turn.turnId, 'DENTRO').evento_anulable;
    expect(turn.undo(exit, 'error_de_registro').isNew).toBe(true);
    const busy = turn.board().boxes.find(({ box }) => box.toUpperCase() === 'BOX-2');
    expect(busy?.en_atencion).toEqual(['DENTRO', 'Q']);
  });

  test('una confirmación abierta sobre una visita anterior no pasa a quien volvió', () => {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'));
    const visita = turn.visitOf();
    turn.send(
      careStart('I', '07:10'),
      discharge('A', '07:20'),
      arrival('L2', '07:30'),
      triage('T2', '07:31', 2),
    );
    expect(errorCode(() => turn.passTo('BOX-4', { visita }))).toBe('estado_no_permite');
    expect(patients(turn.board())).toEqual(['P']);
  });
});

describe('salida', () => {
  /** P entró a BOX-4 a las 07:10. */
  function inCare() {
    const turn = openTurn();
    turn.send(...waiting('P', '07:00'), careStart('I', '07:10', 'P', 'BOX-4'));
    return turn;
  }

  test.each([
    ['alta', 'alta'],
    ['hospitalizacion', 'hospitalizacion'],
  ] as const)('%s cierra la visita; repetirla ya estaba', (tipo, etapa) => {
    const turn = inCare();
    const visita = turn.visitOf();
    expect(turn.leave(tipo)).toMatchObject({
      isNew: true,
      response: { episodio: { etapa, hora_cierre: time('08:00') } },
    });
    turn.advanceTo('08:10');
    expect(turn.leave(tipo, { visita }).isNew).toBe(false);
    expect(turn.leave(tipo, { visita, hora: time('08:00') }).isNew).toBe(false);
  });

  test('a quien ya salió no hay que darle otra salida: responde cómo salió y no cambia nada', () => {
    const turn = inCare();
    const visita = turn.visitOf();
    turn.advanceTo('08:10');
    // La informa otro sistema mientras alguien la anota aquí, con otro tipo.
    turn.send(discharge('A', '08:05'));
    const { version } = turn.board();
    expect(turn.leave('hospitalizacion', { visita })).toMatchObject({
      isNew: false,
      response: { episodio: { etapa: 'alta', hora_cierre: time('08:05') } },
    });
    expect(turn.board().version).toBe(version);
  });

  test('con hora, otro tipo o una posterior a la que figura no cambia nada', () => {
    const turn = inCare();
    turn.leave('alta', { hora: time('07:40') });
    const refused = [
      'estado_no_permite',
      'No se registró la salida de P: ya figura una a las 07:40. Si esa está mal, corrígela primero. Si volvió, registra su llegada.',
    ];
    expect(refusalOf(turn, () => turn.leave('hospitalizacion', { hora: time('07:40') }))).toEqual(
      refused,
    );
    expect(refusalOf(turn, () => turn.leave('alta', { hora: time('07:45') }))).toEqual(refused);
  });

  test('de quien no pasó a un box, o antes de que pasara, no se registra', () => {
    const turn = inCare();
    const earlier = [
      'estado_no_permite',
      'No se registró el alta de P a las 07:05: lo último que figura es de las 07:10. P figura en atención en BOX-4 desde las 07:10. Revisa la hora o corrige primero ese registro.',
    ];
    expect(refusalOf(turn, () => turn.leave('alta', { hora: time('07:05') }))).toEqual(earlier);
    turn.leave();
    expect(refusalOf(turn, () => turn.leave('alta', { hora: time('07:05') }))[1]).toContain(
      'lo último que figura es de las 07:10',
    );
    turn.send(...waiting('Q', '07:00'));
    expect(refusalOf(turn, () => turn.leave('alta', {}, 'Q'))).toEqual([
      'estado_no_permite',
      'No se registró el alta de Q: todavía no pasa a un box. Registra primero ese paso.',
    ]);
    expect(errorCode(() => turn.leave('alta', { tipo: 'fuga' }, 'Q'))).toBe('solicitud_invalida');
  });

  test('una salida anterior a la registrada vale, y deja entrar a quien había vuelto', () => {
    const order = inCare();
    const event = inCare();
    const later = [arrival('L2', '07:30'), triage('T2', '07:32', 2), discharge('A', '07:50')];
    order.send(...later);
    event.send(...later);
    expect(order.board().por_aclarar).toMatchObject([{ causa: 'falta_llegada', categoria: 2 }]);

    const visita = order.visitOf();
    expect(order.leave('hospitalizacion', { hora: time('07:25') })).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'hospitalizacion', hora_cierre: time('07:25') } },
    });
    expect(order.board()).toMatchObject({
      cola: [{ paciente_id: 'P', categoria_triage: 2, espera_min: 28 }],
      por_aclarar: [],
    });
    expect(order.leave('hospitalizacion', { visita, hora: time('07:25') }).isNew).toBe(false);

    event.send({ ...discharge('H', '07:25'), tipo: 'hospitalizacion' });
    const seen = ({ board }: typeof order) => {
      const { cola, por_aclarar, resumen, esperando_triage } = board();
      return { cola, por_aclarar, resumen, esperando_triage };
    };
    expect(seen(order)).toEqual(seen(event));
  });
});

describe('toda orden', () => {
  test('en el mismo minuto de una visita completa, quien vuelve queda en otra', () => {
    const turn = openTurn();
    // En un mismo minuto las llegadas se ordenan por código, y la del tablero quedaría primero.
    turn.send(
      arrival('z-L', '08:00'),
      triage('z-T', '08:00', 3),
      careStart('z-I', '08:00'),
      discharge('z-A', '08:00'),
    );
    expect(turn.arrive().isNew).toBe(true);
    expect(turn.app.patient(turn.turnId, 'P').episodios).toMatchObject([
      { etapa: 'alta' },
      { etapa: 'esperando_triage' },
    ]);
  });

  test('si no se puede guardar no cambia nada, y se puede repetir', () => {
    const faulty = faultyStore();
    const turn = openTurn({ store: faulty.store });
    faulty.fail('appendLog');
    expect(() => turn.arrive()).toThrow('Disco lleno.');
    faulty.fail(null);
    expect(turn.board().esperando_triage).toEqual([]);
    expect(turn.arrive().isNew).toBe(true);
  });

  test('en un turno que no existe lo dice', () => {
    const { app } = startService();
    expect(errorCode(() => app.registerArrival('nadie', 'P', {}))).toBe('turno_no_encontrado');
  });
});

describe('códigos reservados', () => {
  test.each(['tablero-1', 'TABLERO-1', 'SIM-E-1', 'sim-1'])(
    '%s no se admite desde afuera',
    async (id) => {
      const turn = openTurn();
      const message =
        'No se registró la llegada de P: los códigos que empiezan con tablero- o SIM- están reservados. Envíalo con otro código.';
      expect(refusalOf(turn, () => turn.send(arrival(id, '07:00')))).toEqual([
        'solicitud_invalida',
        message,
      ]);
      const batch = turn.app.receiveBatch(turn.turnId, JSON.stringify(arrival(id, '07:00')));
      await turn.timers.advance(0);
      expect(await batch).toMatchObject({
        aceptados: 0,
        invalidos: [{ linea: 1, mensaje: message }],
      });
    },
  );
});
