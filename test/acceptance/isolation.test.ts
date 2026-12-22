import { expect, test } from 'vitest';
import type { ErrorResponse } from '../../src/contract.ts';
import type { Turn } from './client.ts';
import {
  arrival,
  at,
  bedSystemAssignments,
  openService,
  pausedTurn,
  temporaryFiles,
  triage,
  until,
} from './support.ts';

/** Todo lo que un turno muestra. El vencimiento no cuenta: consultar ya es usarlo. */
async function everything(turn: Turn) {
  const { turno: _, ...board } = await turn.board();
  return {
    board,
    log: await turn.log(),
    metrics: await turn.metrics(),
    patient: await turn.patient('PAC-1'),
  };
}

test('lo que pasa en un turno no se ve ni cambia nada en otro', async () => {
  const files = temporaryFiles();
  const client = await openService(files);
  const [mine, other] = [await pausedTurn(client), await pausedTurn(client)];
  expect(mine.id).not.toBe(other.id);
  // La misma persona y los mismos identificadores en ambos: cada turno los cuenta como suyos.
  for (const turn of [mine, other]) {
    expect((await turn.send(arrival('EV-1', '08:00', 'PAC-1'))).status).toBe(201);
    expect((await turn.send(triage('EV-2', '08:05', 'PAC-1', 4))).status).toBe(201);
  }
  const before = await everything(other);

  await mine.send(arrival('EV-3', '08:30', 'PAC-2'));
  await mine.sendBatch(JSON.stringify(triage('EV-4', '08:35', 'PAC-2', 1)));
  await mine.controlClock({ accion: 'avanzar', hasta: at('14:00') });
  await mine.setBedsDown(true);
  const { clave } = await mine.requestBox('PAC-1');
  await until('pendiente de box', async () =>
    (await mine.board()).resumen.pendientes_de_box === 1 ? true : undefined,
  );

  expect(await everything(other)).toEqual(before);
  expect((await other.queue(at('08:05'))).cola).toHaveLength(1);
  const unknown = await client.call<ErrorResponse>('GET', `/turnos/${other.id}/pacientes/PAC-2`);
  expect(unknown.status).toBe(404);
  expect(unknown.body.error.codigo).toBe('paciente_no_encontrado');
  // La clave es la misma en los dos turnos, pero la asignación es solo de uno.
  const release = `/turnos/${other.id}/asignaciones/${encodeURIComponent(clave)}/cierre`;
  expect((await client.call('POST', release)).status).toBe(404);

  // La caída era del otro sistema de camas.
  await other.requestBox('PAC-1');
  await until('box del otro turno', async () =>
    (await other.board()).cola[0]?.asignacion?.estado === 'asignado' ? true : undefined,
  );
  expect(bedSystemAssignments(files, other.id)).toHaveLength(1);
  expect(bedSystemAssignments(files, mine.id)).toEqual([]);

  // Eliminar uno deja al otro igual.
  const alive = await everything(other);
  await mine.remove();
  expect(await everything(other)).toEqual(alive);
  expect((await client.health()).turnos_activos).toBe(1);
}, 30_000);

test('dos turnos a la vez: con las camas caídas en uno, el otro sigue recibiendo box', async () => {
  const client = await openService();
  const [down, healthy] = [await pausedTurn(client), await pausedTurn(client)];
  const people = ['PAC-1', 'PAC-2', 'PAC-3'];
  for (const turn of [down, healthy]) {
    for (const [index, name] of people.entries()) {
      await turn.send(arrival(`L-${index}`, '08:00', name));
      await turn.send(triage(`T-${index}`, '08:05', name, 4));
    }
  }
  await down.setBedsDown(true);
  // Las seis solicitudes se cruzan: las mismas personas, con la misma clave en los dos.
  await Promise.all(people.flatMap((name) => [down.requestBox(name), healthy.requestBox(name)]));
  await until('las tres pendientes', async () =>
    (await down.board()).resumen.pendientes_de_box === 3 ? true : undefined,
  );
  const states = async (turn: Turn) =>
    (await turn.board()).cola.map(({ asignacion }) => asignacion?.estado);
  await until('los tres boxes', async () =>
    (await states(healthy)).every((state) => state === 'asignado') ? true : undefined,
  );

  expect(await states(down)).not.toContain('asignado');
  expect(await down.board()).toMatchObject({
    simulador: { caido: true },
    sistema_camas: { ultimo_box_a_las: null },
  });
  expect(await healthy.board()).toMatchObject({
    simulador: { caido: false },
    sistema_camas: { estado: 'disponible', ultimo_box_a_las: at('08:05'), desde: null },
    resumen: { pendientes_de_box: 0 },
  });
}, 30_000);

test('sin el identificador exacto no hay nada que ver ni que cambiar', async () => {
  const client = await openService();
  const turn = await pausedTurn(client);
  await turn.send(arrival('EV-1', '08:00', 'PAC-1'));
  // 128 bits al azar ocupan al menos 22 caracteres en una dirección.
  expect(turn.id.length).toBeGreaterThanOrEqual(22);

  const last = turn.id.at(-1) === 'a' ? 'b' : 'a';
  const requests: Array<[method: string, path: string, body?: string]> = [
    ['GET', '/tablero'],
    ['GET', '/stream'],
    ['GET', '/cola'],
    ['GET', '/bitacora'],
    ['GET', '/metricas'],
    ['GET', '/relevo'],
    ['POST', '/pacientes/PAC-2/llegada', '{}'],
    ['POST', '/eventos/EV-1/anulacion', JSON.stringify({ motivo: 'error_de_registro' })],
    ['POST', '/extension', JSON.stringify({ fin: '2026-12-17T06:00' })],
    ['GET', '/pacientes/PAC-1'],
    ['POST', '/pacientes/PAC-1/asignacion'],
    ['POST', '/eventos', JSON.stringify(arrival('EV-2', '08:00', 'PAC-2'))],
    ['PUT', '/reloj', JSON.stringify({ accion: 'pausar' })],
    ['PUT', '/simulador', JSON.stringify({ caido: true })],
    ['DELETE', ''],
  ];
  for (const [method, path, body] of requests) {
    const reply = await client.call<ErrorResponse>(
      method,
      `/turnos/${turn.id.slice(0, -1)}${last}${path}`,
      body,
    );
    expect([method, path, reply.status, reply.body.error.codigo]).toEqual([
      method,
      path,
      404,
      'turno_no_encontrado',
    ]);
  }
  expect((await turn.board()).esperando_triage).toHaveLength(1);
});
