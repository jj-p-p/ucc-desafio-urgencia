import { expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { acceptanceExamples, officialEvents } from '../support/fixtures.ts';
import type { Turn } from './client.ts';
import {
  alertsAbout,
  arrival,
  at,
  bedSystemAssignments,
  firstReservation,
  inForce,
  type Luck,
  openService,
  pausedTurn,
  seedFor,
  temporaryFiles,
  triage,
  until,
} from './support.ts';

const { criterios_1_y_2: morning } = acceptanceExamples();

/** Un turno con las cuatro personas de los criterios 1 y 2, a las 11:05. */
async function morningTurn(): Promise<Turn> {
  const people = morning.cola_esperada.map(({ paciente_id }) => paciente_id);
  const turn = await pausedTurn(await openService());
  for (const event of officialEvents()) {
    if (people.includes(event.paciente_id) && event.fecha_hora <= morning.corte) {
      expect((await turn.send(event)).status).toBe(201);
    }
  }
  await turn.controlClock({ accion: 'avanzar', hasta: morning.corte });
  return turn;
}

test('criterio 1: a las 11:05 el orden es PAC-103, PAC-104, PAC-101 y PAC-102', async () => {
  const turn = await morningTurn();
  const order = ['PAC-103', 'PAC-104', 'PAC-101', 'PAC-102'];
  const { corte, cola } = await turn.queue();
  expect(corte).toBe(morning.corte);
  expect(cola.map(({ paciente_id }) => paciente_id)).toEqual(order);
  expect(cola.map(({ posicion }) => posicion)).toEqual([1, 2, 3, 4]);
  expect((await turn.board()).cola.map(({ paciente_id }) => paciente_id)).toEqual(order);
});

test('criterio 2: PAC-104 figura como C3 por escalamiento y el registro dice por qué', async () => {
  const turn = await morningTurn();
  const { cola } = await turn.queue(morning.corte);
  expect(
    cola.map(({ paciente_id, categoria_efectiva, escalada, motivo }) => ({
      paciente_id,
      categoria_efectiva,
      escalada,
      motivo,
    })),
  ).toEqual(morning.cola_esperada);
  expect(cola[1]).toMatchObject({ categoria_triage: 4, espera_min: 245, objetivo_min: 120 });

  const escalations = (await turn.log()).filter(({ tipo }) => tipo === 'escalamiento');
  expect(escalations).toMatchObject([{ paciente_id: 'PAC-104', hora: at('11:01'), corrige: null }]);
  expect(escalations[0]?.detalle).toMatch(/C4 a C3.*241 min.*2 x 120 min/);
});

/** Todo lo que se puede saber de un turno, sin lo propio de cada turno ni de cada solicitud. */
async function finalState(turn: Turn, patientId: string) {
  const { reloj, resumen, cola, esperando_triage, por_aclarar, alertas }: Board =
    await turn.board();
  const { episodios, asignaciones } = await turn.patient(patientId);
  return {
    reloj,
    resumen,
    cola,
    esperando_triage,
    por_aclarar,
    alertas: alertas.map(({ alerta_id: _, ...alert }) => alert),
    episodios,
    asignaciones,
    bitacora: (await turn.log()).map(({ registrada_en: _, ...entry }) => entry),
  };
}

test('criterio 3: el mismo evento enviado dos veces deja el estado de enviarlo una vez', async () => {
  const client = await openService();
  const [once, twice] = [await pausedTurn(client), await pausedTurn(client)];
  const events = [
    arrival('EV-1', '08:00', 'PAC-1'),
    triage('EV-2', '08:05', 'PAC-1', 3),
    arrival('EV-3', '10:30', 'PAC-2'),
  ];
  for (const event of events) {
    expect((await once.send(event)).status).toBe(201);
    expect((await twice.send(event)).status).toBe(201);
    const { status, body } = await twice.send(event);
    expect(status).toBe(200);
    expect(body).toMatchObject({ resultado: 'duplicado', conflicto: false, codigo_rechazo: null });
  }
  // También cuando el turno ya siguió su curso.
  for (const event of events) expect((await twice.send(event)).body.resultado).toBe('duplicado');

  const state = await finalState(once, 'PAC-1');
  expect(state.cola).toMatchObject([{ paciente_id: 'PAC-1', categoria_efectiva: 2 }]);
  expect(await finalState(twice, 'PAC-1')).toEqual(state);
  expect((await twice.metrics()).eventos).toMatchObject({ aceptados: 3, duplicados: 6 });
});

test('criterio 4: un alta antes del triage se rechaza y queda informada', async () => {
  const turn = await pausedTurn(await openService());
  await turn.send(arrival('EV-1', '08:00', 'PAC-1'));
  const { status, body } = await turn.send({
    event_id: 'EV-2',
    paciente_id: 'PAC-1',
    tipo: 'alta',
    fecha_hora: at('08:10'),
  });
  expect(status).toBe(409);
  expect(body).toMatchObject({ resultado: 'rechazado', codigo_rechazo: 'sin_triage' });
  expect(body.motivo).toBeTruthy();

  const board = await turn.board();
  expect(board.esperando_triage).toMatchObject([{ paciente_id: 'PAC-1' }]);
  expect(alertsAbout(board.alertas, 'PAC-1')).toEqual([
    expect.objectContaining({ tipo: 'evento_rechazado', nivel: 3 }),
  ]);
  const rejections = (await turn.log()).filter(({ tipo }) => tipo === 'evento_rechazado');
  expect(rejections).toMatchObject([{ paciente_id: 'PAC-1', hora: at('08:10') }]);
  expect((await turn.metrics()).eventos).toMatchObject({ aceptados: 1, rechazados: 1 });
  expect((await turn.send(triage('EV-3', '08:15', 'PAC-1', 3))).status).toBe(201);
});

/** Un turno con PAC-1 primero y PAC-2 después, y la clave con que se pide box para PAC-1. */
async function waitingTurn(...luck: Luck[]) {
  const files = temporaryFiles();
  const key = '2026-12-16:PAC-1:EV-1';
  const turn = await pausedTurn(await openService(files), seedFor(key, ...luck));
  await turn.send(arrival('EV-1', '08:00', 'PAC-1'));
  await turn.send(triage('EV-2', '08:05', 'PAC-1', 2));
  await turn.send(arrival('EV-3', '08:06', 'PAC-2'));
  await turn.send(triage('EV-4', '08:10', 'PAC-2', 3));
  return { files, key, turn };
}

const order = (board: Board) => board.cola.map(({ paciente_id }) => paciente_id);

const assignmentIn = (status: string, turn: Turn) =>
  until(`asignación en ${status}`, async () => {
    const assignment = (await turn.board()).cola[0]?.asignacion;
    return assignment?.estado === status ? assignment : undefined;
  });

test('criterio 5: una asignación que falla dos veces y luego funciona deja un solo box', async () => {
  const { files, key, turn } = await waitingTurn('no_disponible', 'no_disponible', 'asignado');
  expect(await turn.requestBox('PAC-1')).toMatchObject({ clave: key, paciente_id: 'PAC-1' });

  const assigned = await assignmentIn('asignado', turn);
  expect(assigned).toMatchObject({
    clave: key,
    box: expect.stringMatching(/^BOX-[1-8]$/),
    rondas: 1,
    intentos_totales: 3,
  });
  expect((await turn.metrics()).camas).toMatchObject({
    solicitudes: 1,
    intentos: 3,
    reintentos: 2,
    intentos_por_resultado: expect.objectContaining({ no_disponible: 2, asignado: 1 }),
  });

  // Pedirlo otra vez devuelve el mismo, sin volver a consultar.
  expect(await turn.requestBox('PAC-1')).toEqual(assigned);
  expect(bedSystemAssignments(files, turn.id)).toEqual([
    { paciente_id: 'PAC-1', clave: key, box: assigned.box },
  ]);
  expect(order(await turn.board())).toEqual(['PAC-1', 'PAC-2']);
}, 30_000);

test('si se pierden dos respuestas que sí reservaron, el box informado es el reservado', async () => {
  const { files, key, turn } = await waitingTurn(
    'respuesta_perdida',
    'respuesta_perdida',
    'asignado',
  );
  await turn.requestBox('PAC-1');
  const reserved = await firstReservation(files, turn.id);
  const assigned = await assignmentIn('asignado', turn);
  expect(assigned).toMatchObject({ clave: key, rondas: 1, intentos_totales: 3 });
  expect((await turn.metrics()).camas.intentos_por_resultado.tiempo_agotado).toBe(2);
  expect(assigned.box).toBe(reserved.box);
  expect(bedSystemAssignments(files, turn.id)).toEqual([reserved]);
}, 30_000);

test('criterio 6: si el sistema de camas no responde, queda pendiente de box y en la cola', async () => {
  // El cuarto intento es el primero después de la caída.
  const { files, key, turn } = await waitingTurn(
    'no_disponible',
    'no_disponible',
    'no_disponible',
    'asignado',
  );
  expect(await turn.setBedsDown(true)).toMatchObject({ caido: true });
  await turn.requestBox('PAC-1');

  const pending = await assignmentIn('pendiente_de_box', turn);
  expect(pending).toMatchObject({
    clave: key,
    box: null,
    rondas: 1,
    intentos_totales: 3,
    pendiente_desde: at('08:10'),
  });
  const board = await turn.board();
  expect(order(board)).toEqual(['PAC-1', 'PAC-2']);
  expect(board.resumen).toMatchObject({ esperando: 2, pendientes_de_box: 1 });
  expect(alertsAbout(board.alertas, 'PAC-1')).toContainEqual({
    tipo: 'pendiente_de_box',
    nivel: 1,
    vigente: true,
  });
  const states = inForce(await turn.log())
    .filter(({ tipo }) => tipo === 'asignacion')
    .map(({ estado_nuevo }) => estado_nuevo);
  expect(states).toEqual(['solicitando', 'pendiente_de_box']);

  // Cuando el sistema vuelve, se resuelve sin que nadie insista.
  await turn.setBedsDown(false);
  const assigned = await assignmentIn('asignado', turn);
  expect(assigned.clave).toBe(key);
  expect(bedSystemAssignments(files, turn.id)).toEqual([
    { paciente_id: 'PAC-1', clave: key, box: assigned.box },
  ]);
  const resolved = await turn.board();
  expect(resolved.resumen.pendientes_de_box).toBe(0);
  expect(
    alertsAbout(resolved.alertas, 'PAC-1').filter(({ tipo }) => tipo === 'pendiente_de_box'),
  ).toEqual([{ tipo: 'pendiente_de_box', nivel: 1, vigente: false }]);
}, 30_000);
