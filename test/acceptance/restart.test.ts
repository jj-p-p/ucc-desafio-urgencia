import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { startSimulator } from '../../src/simulator/server.ts';
import { acceptanceExamples, officialEvents } from '../support/fixtures.ts';
import { createClient } from './client.ts';
import { openScreen } from './screen.ts';
import {
  arrival,
  at,
  bedSystemAssignments,
  EVENTS_FILE,
  firstReservation,
  seedFor,
  temporaryFiles,
  until,
} from './support.ts';

const main = fileURLToPath(new URL('../../src/main.ts', import.meta.url));
const MORNING = acceptanceExamples().criterios_1_y_2.corte;

/**
 * Al volver, el servicio debe usar la misma dirección: es la que conoce la pantalla. Se busca bajo
 * los puertos que el sistema reparte solo, porque otra prueba podría recibir ese mismo mientras el
 * servicio está abajo.
 */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const server = createServer().listen(port, '127.0.0.1');
    const isFree = await once(server, 'listening').then(
      () => true,
      () => false,
    );
    if (!isFree) continue;
    server.close();
    await once(server, 'close');
    return port;
  }
}

/** El servicio como proceso aparte, con sus archivos. Camas sigue en marcha, como otro contenedor. `kill` lo termina sin avisarle. */
async function machine() {
  const files = temporaryFiles();
  const beds = await startSimulator({
    seed: 1,
    timeScale: 0.5,
    database: files.simulatorDatabase,
    host: '127.0.0.1',
    port: 0,
  });
  onTestFinished(() => beds.close());
  const port = await freePort();
  const client = createClient(`http://127.0.0.1:${port}`);
  let running: ChildProcess | undefined;

  async function kill(): Promise<void> {
    if (!running || running.exitCode !== null || running.signalCode !== null) return;
    running.kill('SIGKILL');
    await once(running, 'exit');
  }
  onTestFinished(kill);

  return {
    url: `http://127.0.0.1:${port}`,
    files,
    client,
    kill,
    async start(): Promise<void> {
      const child = spawn(process.execPath, [main], {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          URGENCIA_HOST: '127.0.0.1',
          URGENCIA_PORT: String(port),
          URGENCIA_DB: files.database,
          URGENCIA_BED_URL: beds.url,
          URGENCIA_BED_TIME_SCALE: '0.5',
          URGENCIA_TRUST_PROXY: '1',
          URGENCIA_EVENTS_FILE: EVENTS_FILE,
        },
      });
      running = child;
      let errors = '';
      child.stderr.on('data', (chunk) => {
        errors += chunk;
      });
      await until('el servicio responde', async () => {
        if (child.exitCode !== null) throw new Error(`El servicio terminó: ${errors}`);
        return client.health().catch(() => undefined);
      });
    },
  };
}

/** Lo que no depende del pedido de box, que sigue avanzando después de volver. */
const queueOf = ({ cola }: Board) => cola.map(({ asignacion: _, ...row }) => row);

test('terminado a la fuerza a mitad de una ronda, vuelve con todo y un solo box', async () => {
  const { files, client, start, kill } = await machine();
  const arrivalId = officialEvents().find(
    ({ paciente_id, tipo }) => paciente_id === 'PAC-103' && tipo === 'llegada',
  )?.event_id;
  const key = `2026-12-16:PAC-103:${arrivalId}`;

  await start();
  const turn = await client.createTurn({
    datos: 'oficial',
    // El primer intento reserva el box, pero la respuesta tarda más que el límite.
    semilla: seedFor(key, 'respuesta_perdida', 'asignado'),
  });
  await turn.controlClock({ accion: 'avanzar', hasta: MORNING });
  expect((await turn.send(arrival('EXT-1', '11:05', 'EXTERNO'))).status).toBe(201);
  expect((await turn.requestBox('PAC-103')).clave).toBe(key);
  const reserved = await firstReservation(files, turn.id);
  const before = { board: await turn.board(), log: await turn.log() };
  const inFlight = before.board.cola.find(({ paciente_id }) => paciente_id === 'PAC-103');
  expect(inFlight?.asignacion).toMatchObject({ estado: 'solicitando', intento_actual: 1 });
  await kill();
  await expect(client.health()).rejects.toThrow();

  await start();
  const board = await turn.board();
  expect(board.arranque).not.toBe(before.board.arranque);
  expect(board.reloj).toEqual(before.board.reloj);
  expect(queueOf(board)).toEqual(queueOf(before.board));
  expect(board.esperando_triage).toEqual(before.board.esperando_triage);
  expect(board.eventos_recientes).toEqual(before.board.eventos_recientes);
  expect((await turn.log()).slice(0, before.log.length)).toEqual(before.log);

  const assigned = await until('box asignado', async () => {
    const { cola } = await turn.board();
    const row = cola.find(({ paciente_id }) => paciente_id === 'PAC-103');
    return row?.asignacion?.estado === 'asignado' ? row.asignacion : undefined;
  });
  expect(assigned).toMatchObject({ clave: key, box: reserved.box, intentos_totales: 2 });
  expect((await turn.metrics()).camas).toMatchObject({
    solicitudes: 1,
    intentos_por_resultado: expect.objectContaining({ interrumpido: 1, asignado: 1 }),
  });
  expect(bedSystemAssignments(files, turn.id)).toEqual([reserved]);
  const lastBefore = before.log.at(-1)?.secuencia ?? 0;
  // No se sabía si el intento cortado reservó: eso es estar pendiente de box.
  const statuses = (await turn.log())
    .filter(({ tipo, secuencia }) => tipo === 'asignacion' && secuencia > lastBefore)
    .map(({ estado_nuevo }) => estado_nuevo);
  expect(statuses[0]).toBe('pendiente_de_box');
  expect(statuses.filter((status) => status === 'asignado')).toHaveLength(1);
  expect(queueOf(await turn.board())).toEqual(queueOf(before.board));

  // La jornada sigue desde donde quedó.
  await turn.controlClock({ accion: 'avanzar', hasta: at('11:20') });
  expect((await turn.queue()).cola.map(({ paciente_id }) => paciente_id)).not.toContain('PAC-104');
}, 60_000);

test('una pantalla abierta se pone al día sola tras el reinicio', async () => {
  const { url, client, start, kill } = await machine();
  await start();
  const turn = await client.createTurn({ datos: 'oficial' });
  await turn.controlClock({ accion: 'avanzar', hasta: MORNING });

  const screen = openScreen(url, turn.id);
  onTestFinished(screen.close);
  const shows = (what: string, isReady: (board: Board) => boolean) =>
    until(what, async () => {
      const board = screen.board();
      return screen.state() === 'conectada' && board && isReady(board) ? board : undefined;
    });

  // El primer tablero llega al conectarse, sin esperar un cambio.
  const first = await shows('la pantalla muestra el turno', ({ reloj }) => reloj.hora === MORNING);
  await turn.controlClock({ accion: 'avanzar', hasta: at('11:06') });
  await shows('la pantalla sigue los cambios', ({ reloj }) => reloj.hora === at('11:06'));

  await kill();
  await until('la pantalla nota el corte', async () =>
    screen.state() === 'sin_conexion' ? true : undefined,
  );
  await start();
  const recovered = await shows(
    'la pantalla vuelve sola',
    ({ arranque }) => arranque !== first.arranque,
  );
  expect(recovered.turno.turno_id).toBe(turn.id);
  expect(recovered.reloj.hora).toBe(at('11:06'));

  await turn.controlClock({ accion: 'avanzar', hasta: at('11:20') });
  await shows('los cambios vuelven a llegar', ({ reloj }) => reloj.hora === at('11:20'));

  await turn.remove();
  await until('la pantalla sabe que el turno terminó', async () =>
    screen.state() === 'terminada' ? true : undefined,
  );
}, 60_000);
