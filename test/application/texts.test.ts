import { expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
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

const PROBE_PAUSE = 15_000;
const watch = { board: () => {}, ended: () => {} };

/** Lo que una persona lee en la bitácora, en orden. */
const details = (turn: Pick<ReturnType<typeof emptyTurn>, 'log'>) =>
  turn.log().map(({ detalle }) => detalle);

test('la bitácora cuenta la visita completa', () => {
  const turn = emptyTurn();
  turn.send(...waiting('P', '07:00', 1), ...waiting('Q', '07:00', 2));
  turn.advanceTo('07:11');
  turn.send(careStart('I', '07:12', 'P', 'BOX-2'), discharge('A', '07:20'));
  turn.send(careStart('J', '07:21', 'Q', 'BOX-3'), {
    event_id: 'H',
    paciente_id: 'Q',
    tipo: 'hospitalizacion',
    fecha_hora: time('07:30'),
  });
  expect(details(turn)).toEqual([
    'P llegó (P-llegada).',
    'Triage C1 de P (P-triage).',
    'Q llegó (Q-llegada).',
    'Triage C2 de Q (Q-triage).',
    'P sigue esperando en C1, que es de atención inmediata.',
    'Q superó los 10 min de espera de C2.',
    'Empezó la atención de P en BOX-2 (I).',
    'Alta de P (A).',
    'Empezó la atención de Q en BOX-3 (J).',
    'Hospitalización de Q (H).',
  ]);
  expect(turn.log().at(-1)).toMatchObject({
    estado_anterior: 'en_atencion',
    estado_nuevo: 'hospitalizacion',
  });
  expect(turn.app.patient(turn.turnId, 'Q').episodios).toMatchObject([
    { etapa: 'hospitalizacion' },
  ]);
});

test('lo que no se puede hacer se explica a quien lo pidió', async () => {
  const turn = emptyTurn();
  const { app, turnId } = turn;
  const messageOf = (work: () => unknown) => {
    try {
      work();
    } catch (error) {
      if (error instanceof ApplicationError) return error.message;
    }
    return null;
  };
  turn.send(...waiting('P', '07:00'), arrival('L', '07:00', 'Q'));
  app.requestBox(turnId, 'P');
  await turn.timers.advance(0);
  for (let count = 0; count < 10; count++) app.subscribe(turnId, { ...watch });
  expect([
    messageOf(() => app.board('otro')),
    messageOf(() => app.patient(turnId, 'X')),
    messageOf(() => app.requestBox(turnId, 'X')),
    messageOf(() => app.requestBox(turnId, 'Q')),
    messageOf(() => app.confirmRelease(turnId, 'otra')),
    messageOf(() => app.confirmRelease(turnId, '2026-12-16:P:P-llegada')),
    messageOf(() => app.subscribe(turnId, { ...watch })),
    messageOf(() => turn.advanceTo('06:59')),
  ]).toEqual([
    'El turno no existe o venció.',
    'X no figura en este turno. Revisa el código; si llegó, registra su llegada.',
    'No se registró nada. X no figura en este turno. Revisa el código; si llegó, registra su llegada.',
    'No se pidió box para Q: solo se pide para quien está en la cola. Q espera triage. Abre Q antes de seguir.',
    'No se cambió nada: ese registro ya no figura en el turno. Actualiza la página.',
    'No se marcó nada: la solicitud de P no tiene un box por revisar. Abre P para ver cómo quedó.',
    'Este turno ya tiene 10 pantallas conectadas y esta no pudo sumarse. Cierra una y actualiza esta.',
    'La hora del turno ya es 07:00 y no retrocede. Elige una posterior.',
  ]);
  turn.advanceTo('2026-12-17T06:00');
  expect(messageOf(() => app.controlClock(turnId, { accion: 'reproducir', velocidad: 1 }))).toBe(
    'El turno terminó a las 06:00. Extiéndelo para reproducir.',
  );
  expect(messageOf(() => turn.advanceTo('mañana'))).toBe('La solicitud no es válida.');
});

test('cada rechazo explica qué falta', () => {
  const turn = emptyTurn();
  turn.send(
    triage('R1', '07:00', 3),
    arrival('L', '07:01'),
    careStart('R2', '07:02'),
    triage('T', '07:03', 3),
    discharge('R3', '07:04'),
    triage('R4', '07:05', 3),
    careStart('I', '07:06'),
    discharge('A', '07:07'),
    discharge('R5', '07:08'),
    arrival('R6', '2062-12-16T07:00'),
  );
  const rejected = turn.log().filter(({ tipo }) => tipo === 'evento_rechazado');
  expect(rejected.map(({ detalle }) => detalle)).toEqual([
    'R1: No se registró el triage C3 de P: falta su llegada. Regístrala primero, con su hora.',
    'R2: No se registró el paso a BOX-9 de P: todavía no tiene triage. Registra primero su triage.',
    'R3: No se registró el alta de P: todavía no pasa a un box. Registra primero ese paso.',
    'R4: No se registró el triage C3 de P: ya tiene triage C3 de las 07:03. Si empeoró o se anotó mal, usa Cambiar categoría.',
    'R5: No se registró el alta de P: ya salió a las 07:07. Si volvió, registra su llegada.',
    'R6: No se registró la llegada de P: la hora 07:00 del 16-12 queda fuera de este turno. Regístralo otra vez con la hora correcta.',
  ]);
});

test('lo que ya figuraba se dice con su hora y su lugar, según la visita de esa hora', () => {
  const turn = emptyTurn();
  const hospital = (id: string, hour: string) =>
    ({ ...discharge(id, hour), tipo: 'hospitalizacion' }) as const;
  const receipts = turn.send(
    ...waiting('P', '07:00', 3),
    arrival('X1', '07:05'),
    careStart('I', '07:10', 'P', 'BOX-2'),
    careStart('X2', '07:15', 'P', 'BOX-3'),
    triage('X3', '07:16', 1),
    discharge('A', '07:20'),
    hospital('X4', '07:25'),
    arrival('L2', '08:00'),
    // Atrasado: a esa hora la visita vigente era la primera.
    careStart('X5', '07:17', 'P', 'BOX-4'),
  );
  expect(receipts.flatMap(({ motivo }) => motivo ?? [])).toEqual([
    'No se registró la llegada de P: ya figura desde las 07:00. Si es otra persona, usa otro código.',
    'No se registró el paso a BOX-3 de P: figura en BOX-2 desde las 07:10. Revisa en qué box está.',
    'No se registró el triage C1 de P: está en atención. Avisa al equipo de BOX-2.',
    'No se registró la hospitalización de P: ya salió a las 07:20. Si volvió, registra su llegada.',
    'No se registró el paso a BOX-4 de P: figura en BOX-2 desde las 07:10. Revisa en qué box está.',
  ]);
});

test('con el turno terminado, un evento posterior al fin no pide cambiar su hora', () => {
  const turn = emptyTurn();
  const late = '2026-12-17T06:20';
  expect(turn.send(arrival('L', late))[0]?.motivo).toBe(
    'No se registró la llegada de P: la hora 06:20 del 17-12 queda fuera de este turno. Regístralo otra vez con la hora correcta.',
  );
  turn.advanceTo('2026-12-17T06:00');
  const message =
    'No se registró la llegada de P, de las 06:20: es posterior al fin del turno. Extiende el turno y regístralo otra vez con esa misma hora.';
  expect(turn.send(arrival('L2', late))[0]?.motivo).toBe(message);
  expect(turn.board().por_aclarar).toMatchObject([{ causa: 'fuera_de_ventana', mensaje: message }]);
});

test('un conflicto dice cuál se conserva, a quien lo envía y en la bitácora', () => {
  const turn = emptyTurn();
  const [, repeated] = turn.send(arrival('L', '07:00'), arrival('L', '07:05'));
  const message =
    'L llegó otra vez con otros datos de P. Se conserva lo primero: revisa cuál es correcto.';
  expect(details(turn).at(-1)).toBe(message);
  expect(repeated).toMatchObject({ conflicto: true, codigo_rechazo: null, motivo: message });
});

test('un triage rechazado más urgente se muestra con su hora', () => {
  const turn = emptyTurn();
  turn.send(...waiting('P', '07:00', 4), triage('T1', '07:05', 3), triage('T2', '07:10', 2));
  expect(turn.board().por_aclarar).toMatchObject([
    {
      causa: 'triage_mas_urgente',
      mensaje: expect.stringContaining(
        'P sigue como C4: el triage C2 de las 07:10 no cambió nada.',
      ),
    },
  ]);
});

test('las solicitudes de box se cuentan con su resultado', async () => {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('P', '07:00'), ...waiting('Q', '07:00'));
  const { length: before } = turn.log();
  turn.beds.reply = () => 409;
  turn.app.requestBox(turn.turnId, 'P');
  await turn.timers.advance(0);
  turn.beds.reply = () => 503;
  turn.app.requestBox(turn.turnId, 'P');
  await turn.timers.advance(750);
  turn.app.requestBox(turn.turnId, 'P');
  await turn.timers.advance(750);
  turn.send(careStart('I', '07:05', 'P', 'BOX-7'));
  turn.beds.reply = () => 'ok';
  await turn.timers.advance(PROBE_PAUSE);
  turn.app.requestBox(turn.turnId, 'Q');
  await turn.timers.advance(0);
  turn.send(careStart('J', '07:06', 'Q', 'BOX-1'));
  const entries = turn.log().slice(before);
  expect(
    entries
      .filter(({ tipo }) => tipo === 'asignacion')
      .map(({ estado_anterior, estado_nuevo, detalle }) => [
        estado_anterior,
        estado_nuevo,
        detalle,
      ]),
  ).toEqual([
    [null, 'solicitando', 'Se pidió box para P.'],
    [
      'solicitando',
      'requiere_revision',
      'Camas rechazó la solicitud de P. Sigue en la cola: elige el box a mano.',
    ],
    ['requiere_revision', 'solicitando', 'Se pidió box para P.'],
    [
      'solicitando',
      'pendiente_de_box',
      'Camas no contestó. P queda pendiente de box, mantiene su lugar y la solicitud se repite sola. Puedes elegir el box a mano sin esperar.',
    ],
    ['pendiente_de_box', 'pendiente_de_box', 'Se volvió a pedir box a mano para P.'],
    [
      'pendiente_de_box',
      'reemplazada',
      'P pasó a BOX-7 sin box confirmado. Si camas asignó otro a su nombre, aparecerá un aviso.',
    ],
    ['reemplazada', 'cerrada', 'Solicitud de P cerrada: no quedó un box a su nombre.'],
    [null, 'solicitando', 'Se pidió box para Q.'],
    ['solicitando', 'asignado', 'Camas asignó BOX-1 a Q.'],
    ['asignado', 'cerrada', 'Solicitud de Q cerrada: pasó a BOX-1.'],
  ]);
});

test('cada intento dice cómo terminó', async () => {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('P', '07:00'));
  const replies = ['lost', 'broken', { body: null }, 409] as const;
  turn.beds.reply = () => replies[turn.beds.calls.length - 1] ?? 503;
  turn.app.requestBox(turn.turnId, 'P');
  await turn.timers.advance(5_000 + PROBE_PAUSE);
  const attempts = turn.log().filter(({ tipo }) => tipo === 'intento_de_asignacion');
  expect(attempts.map(({ detalle }) => detalle)).toEqual([
    'Ronda 1, intento 1: sin respuesta a tiempo.',
    'Ronda 1, intento 2: error de red.',
    'Ronda 1, intento 3: respuesta inválida.',
    'Ronda 2, intento 1: solicitud rechazada.',
  ]);
});

test('una reproducción que nadie mira anota por qué se detuvo', async () => {
  const turn = officialTurn();
  turn.app.controlClock(turn.turnId, { accion: 'reproducir', velocidad: 1 });
  await turn.timers.advance(6 * 60_000);
  expect(details(turn).at(-1)).toBe('En pausa: 5 min sin pantallas conectadas.');
});

test('el reloj y el simulador anotan cada orden', async () => {
  const turn = officialTurn();
  const { app, turnId } = turn;
  app.controlClock(turnId, { accion: 'reproducir', velocidad: 'real' });
  app.controlClock(turnId, { accion: 'reproducir', velocidad: 15 });
  app.controlClock(turnId, { accion: 'pausar' });
  app.controlSimulator(turnId, { caido: true });
  app.controlSimulator(turnId, { caido: false });
  app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
  await turn.timers.advance(3 * 60_000);
  app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
  await turn.timers.advance(3 * 60_000);
  const orders = turn.log().filter(({ tipo }) => tipo === 'reloj' || tipo === 'simulador');
  expect(
    orders.map(({ estado_anterior, estado_nuevo, detalle }) => [
      estado_anterior,
      estado_nuevo,
      detalle,
    ]),
  ).toEqual([
    ['en_pausa', 'en_marcha', 'Reloj a la hora real.'],
    ['en_marcha', 'en_marcha', 'Reloj a 15 min por segundo.'],
    ['en_marcha', 'en_pausa', 'Reloj en pausa.'],
    ['disponible', 'caido', 'Se simula una caída del sistema de camas.'],
    ['caido', 'disponible', 'Termina la caída simulada del sistema de camas.'],
    ['en_pausa', 'en_marcha', 'Reloj a 5 min por segundo.'],
    ['en_marcha', 'en_pausa', 'Reloj en pausa: la jornada de ejemplo terminó a las 18:37.'],
    ['en_pausa', 'en_marcha', 'Reloj a 5 min por segundo.'],
    [
      'en_marcha',
      'en_pausa',
      'El turno terminó a las 06:00. En la cola: 46. Esperando triage: 0. En atención: 18. Solicitudes sin box: 0.',
    ],
  ]);
});
