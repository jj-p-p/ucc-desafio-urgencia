import { expect, onTestFinished, test } from 'vitest';
import { startSystems } from '../support/systems.ts';
import { type Client, createClient, type Turn } from './client.ts';
import {
  arrival,
  at,
  bedSystemAssignments,
  EVENTS_FILE,
  openService,
  pausedTurn,
  temporaryFiles,
  triage,
  until,
} from './support.ts';

/** El box que da camas, hasta que responda bien. */
const boxFor = (turn: Turn, patientId: string) =>
  until(`box para ${patientId}`, async () => {
    const { cola } = await turn.board();
    return cola.find(({ paciente_id }) => paciente_id === patientId)?.asignacion?.box ?? undefined;
  });

async function passToGivenBox(client: Client, turn: Turn, patientId: string): Promise<string> {
  const box = await boxFor(turn, patientId);
  const { visita } = (await turn.board()).cola.find((row) => row.paciente_id === patientId) ?? {};
  const path = `/turnos/${turn.id}/pacientes/${patientId}/atencion`;
  const reply = await client.call('POST', path, JSON.stringify({ visita, box }));
  expect(reply.status).toBe(201);
  return box;
}

test('en la jornada, a las 12:00 da el único box donde no hay nadie', async () => {
  const client = await openService();
  const turn = await client.createTurn({ datos: 'oficial' });
  await turn.controlClock({ accion: 'avanzar', hasta: at('12:00') });
  const { cola, boxes } = await turn.board();
  expect(boxes.filter(({ en_atencion }) => en_atencion.length === 0)).toMatchObject([
    { box: 'BOX-4' },
  ]);
  const first = cola[0]?.paciente_id ?? '';
  await turn.requestBox(first);
  expect(await boxFor(turn, first)).toBe('BOX-4');
}, 30_000);

test('ocho personas pedidas a la vez pasan cada una al box que le dieron; tras una salida y un reinicio, la novena recibe el que quedó vacío', async () => {
  const files = temporaryFiles();
  const names = Array.from({ length: 9 }, (_, index) => `PAC-${index + 1}`);
  const service = await startSystems({
    ...files,
    bedTimeScale: 0.2,
    host: '127.0.0.1',
    port: 0,
    trustProxy: true,
    eventsFile: EVENTS_FILE,
  });
  onTestFinished(() => service.close());
  const client = createClient(service.url);
  const turn = await pausedTurn(client);
  for (const [index, name] of names.entries()) {
    await turn.send(arrival(`L-${index}`, '08:00', name));
    await turn.send(triage(`T-${index}`, '08:05', name, 3));
  }
  const eight = names.slice(0, 8);
  await Promise.all(eight.map((name) => turn.requestBox(name)));
  const boxes: string[] = [];
  for (const name of eight) boxes.push(await passToGivenBox(client, turn, name));
  expect(new Set(boxes).size).toBe(8);

  await turn.send({
    event_id: 'A-1',
    paciente_id: 'PAC-6',
    tipo: 'alta',
    fecha_hora: (await turn.board()).reloj.hora,
  });
  const before = bedSystemAssignments(files, turn.id);
  await service.close();

  const again = (await openService(files)).turn(turn.id);
  expect(bedSystemAssignments(files, turn.id)).toEqual(before);
  await again.requestBox('PAC-9');
  expect(await boxFor(again, 'PAC-9')).toBe(boxes[5]);
}, 60_000);
