import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { openSimulatorStore } from '../../src/simulator/store.ts';
import { assign, assignments } from '../simulator/support.ts';
import { startSystems } from '../support/systems.ts';
import { createClient } from './client.ts';
import {
  arrival,
  at,
  bedSystemAssignments,
  EVENTS_FILE,
  pausedTurn,
  temporaryFiles,
  triage,
} from './support.ts';

const simulatorMain = fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url));

test('con el servicio apagado, camas sabe quién está en cada box, responde y entrega uno vacío', async () => {
  const files = temporaryFiles();
  const service = await startSystems({
    ...files,
    bedTimeScale: 0.01,
    host: '127.0.0.1',
    port: 0,
    trustProxy: true,
    eventsFile: EVENTS_FILE,
  });
  onTestFinished(() => service.close());
  const turn = await pausedTurn(createClient(service.url));
  // Todos los boxes menos BOX-6. PAC-8 pidió uno antes y pasó a mano a otro.
  const boxes = [1, 2, 3, 4, 5, 7, 8];
  for (const box of boxes) {
    await turn.send(arrival(`L-${box}`, '08:00', `PAC-${box}`));
    await turn.send(triage(`T-${box}`, '08:00', `PAC-${box}`, 3));
  }
  await turn.requestBox('PAC-8');
  for (const box of boxes) {
    await turn.send({
      event_id: `I-${box}`,
      paciente_id: `PAC-${box}`,
      tipo: 'inicio_atencion',
      fecha_hora: at('08:05'),
      box: `BOX-${box}`,
    });
  }
  await service.close();

  const memory = openSimulatorStore(files.simulatorDatabase);
  expect(memory.occupants(turn.id)).toHaveLength(boxes.length);
  memory.close();
  const before = bedSystemAssignments(files, turn.id);

  const child = spawn(process.execPath, [
    simulatorMain,
    '--port=0',
    '--time-scale=0',
    `--database=${files.simulatorDatabase}`,
  ]);
  const closed = once(child, 'close');
  onTestFinished(async () => {
    child.kill();
    await closed;
  });
  const [line] = await once(child.stdout, 'data');
  const url = `${/http:\S+/.exec(String(line))?.[0]}/espacios/${turn.id}`;
  expect(await assignments(url)).toEqual(before);

  // Falla el 40 % de las veces: se repite con la misma clave, como manda el contrato.
  let reply = await assign(url, 'clave-nueva', 'PAC-9');
  for (let attempt = 2; reply.status === 503 && attempt < 50; attempt++) {
    reply = await assign(url, 'clave-nueva', 'PAC-9');
  }
  expect(reply).toMatchObject({ status: 200, body: { paciente_id: 'PAC-9', box: 'BOX-6' } });
}, 60_000);
