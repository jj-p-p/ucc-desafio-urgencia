/**
 * Mide el servicio completo por HTTP, con sus archivos en disco. No es una prueba: los tiempos
 * dependen del equipo. Se ejecuta con `node test/acceptance/measure.ts` y tarda menos de un minuto.
 */
import { type ChildProcess, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS } from '../../src/application/limits.ts';
import type { ClockCommand, IncomingEvent } from '../../src/contract.ts';
import { officialEvents } from '../support/fixtures.ts';
import { type Client, createClient, type Turn } from './client.ts';
import type { LoopDelay } from './measured-service.ts';

const BOARD_GOAL_MS = 50;
const PLAYBACK_MS = 6_000;
/** Con más, no cabrían los pasos que faltan de quienes quedan en la cola y el lote se detendría. */
const BATCH_EVENTS = 1_000;

const print = (text: string) => void process.stdout.write(`${text}\n`);
const ms = (value: number) => `${value.toFixed(1)} ms`;
const kb = (bytes: number) => `${(bytes / 1_000).toFixed(1)} kB`;
const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function percentile(values: readonly number[], fraction: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil(fraction * sorted.length) - 1] ?? Number.NaN;
}

const summary = (times: readonly number[]) =>
  `p50 ${ms(percentile(times, 0.5))}, p95 ${ms(percentile(times, 0.95))}, máximo ${ms(Math.max(...times))} (${times.length} solicitudes)`;

async function timed(work: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await work();
  return performance.now() - start;
}

/** Repite `work` de a una hasta que `isDone`, con una pausa que deja cupo en los topes por origen. */
async function repeatUntil(isDone: () => boolean, work: () => Promise<unknown>): Promise<number[]> {
  const times: number[] = [];
  while (!isDone()) {
    times.push(await timed(work));
    await sleep(20);
  }
  return times;
}

/** La jornada repetida con otras personas hasta juntar `count` eventos distintos, en orden. */
function crowdedDay(count: number): IncomingEvent[] {
  const unique = [...new Map(officialEvents().map((event) => [event.event_id, event])).values()];
  return Array.from({ length: count }, (_, index) => {
    const copy = Math.floor(index / unique.length);
    const event = unique[index % unique.length] as IncomingEvent;
    return {
      ...event,
      event_id: `${event.event_id}-${copy}`,
      paciente_id: `${event.paciente_id}-${copy}`,
    };
  }).sort((a, b) => (a.fecha_hora < b.fecha_hora ? -1 : a.fecha_hora > b.fecha_hora ? 1 : 0));
}

async function fullDayTurn(client: Client): Promise<Turn> {
  const turn = await client.createTurn({ datos: 'oficial' });
  await turn.controlClock({ accion: 'avanzar', hasta: '2026-12-16T18:37' });
  return turn;
}

async function measureBoard(url: string): Promise<void> {
  const owner = createClient(url);
  const turn = await fullDayTurn(owner);
  const times: number[] = [];
  let bytes = 0;
  for (let reader = 0; reader < 4; reader++) {
    const client = createClient(url);
    for (let index = 0; index < 250; index++) {
      times.push(
        await timed(async () => {
          const reply = await client.call('GET', `/turnos/${turn.id}/tablero`);
          if (reply.status !== 200) throw new Error(`El tablero respondió ${reply.status}`);
          bytes = reply.bytes;
        }),
      );
    }
  }
  const p95 = percentile(times, 0.95);
  print(`GET /tablero, jornada completa: ${summary(times)}, ${kb(bytes)}`);
  print(
    `  meta de p95 bajo ${BOARD_GOAL_MS} ms: ${p95 < BOARD_GOAL_MS ? 'se cumple' : 'NO SE CUMPLE'}`,
  );
  await turn.remove();
}

/** Cada evento aceptado es una transacción que espera al disco. */
async function measureTransactions(url: string): Promise<void> {
  for (const [senders, perSender] of [
    [1, 300],
    [16, 100],
  ] as const) {
    const turns = await Promise.all(
      Array.from({ length: senders }, () =>
        createClient(url).createTurn({ datos: 'vacio', inicio: '2026-12-16T06:00' }),
      ),
    );
    const events = crowdedDay(perSender);
    const elapsed = await timed(() =>
      Promise.all(
        turns.map(async (turn) => {
          for (const event of events) {
            const { status } = await turn.send(event);
            if (status !== 201 && status !== 409) throw new Error(`Un evento respondió ${status}`);
          }
        }),
      ),
    );
    const rate = (senders * perSender) / (elapsed / 1_000);
    print(
      `Transacciones, ${senders} ${senders === 1 ? 'cliente' : 'clientes a la vez'}: ${rate.toFixed(0)} por segundo (${senders * perSender} eventos, uno por solicitud)`,
    );
    await Promise.all(turns.map((turn) => turn.remove()));
  }
}

async function measureBatch(url: string, loop: LoopMeter): Promise<void> {
  const other = await fullDayTurn(createClient(url));
  const turn = await createClient(url).createTurn({ datos: 'vacio', inicio: '2026-12-16T06:00' });
  const lines = crowdedDay(BATCH_EVENTS)
    .map((event) => JSON.stringify(event))
    .join('\n');

  let isDone = false;
  loop.reset();
  const [elapsed, waits] = await Promise.all([
    timed(async () => {
      const receipt = await turn.sendBatch(lines).finally(() => {
        isDone = true;
      });
      if (receipt.recibidos !== BATCH_EVENTS || receipt.sin_procesar) {
        throw new Error(`El lote quedó incompleto: ${JSON.stringify(receipt.sin_procesar)}`);
      }
    }),
    repeatUntil(
      () => isDone,
      () => other.board(),
    ),
  ]);
  const { max } = await loop.read();
  print(
    `Lote de ${BATCH_EVENTS} eventos (${kb(Buffer.byteLength(lines))}): ${ms(elapsed)}, atraso máximo del ciclo ${ms(max)}`,
  );
  print(`  GET /tablero de otro turno mientras tanto: ${summary(waits)}`);
  const full = await turn.board();
  const reads = [];
  for (let index = 0; index < 50; index++) reads.push(await timed(() => turn.board()));
  print(`  GET /tablero de ese turno lleno, ${full.cola.length} en cola: ${summary(reads)}`);
  await Promise.all([turn.remove(), other.remove()]);
}

/** Lee y descarta un stream hasta que se aborte. Devuelve cuántos bytes llegaron. */
async function watch(client: Client, turn: Turn, url: string, signal: AbortSignal) {
  let bytes = 0;
  try {
    const response = await fetch(`${url}/api/turnos/${turn.id}/stream`, {
      signal,
      headers: { 'x-forwarded-for': client.origin },
    });
    if (!response.ok || !response.body) throw new Error(`El stream respondió ${response.status}`);
    for await (const chunk of response.body) bytes += chunk.length;
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  return bytes;
}

async function measureRunningTurns(url: string, loop: LoopMeter): Promise<void> {
  const clients = Array.from({ length: LIMITS.maxTurns }, () => createClient(url));
  const turns = await Promise.all(
    clients.map(async (client) => ({
      client,
      turn: await client.createTurn({ datos: 'oficial' }),
    })),
  );
  const probe = createClient(url).turn(turns[0]?.turn.id ?? '');
  // Cada caso parte más tarde que el anterior, con cola en todos los turnos.
  for (const { from, speed, screens } of [
    { from: '08:00', speed: 1, screens: false },
    { from: '09:00', speed: 15, screens: false },
    { from: '12:00', speed: 15, screens: true },
  ] as const) {
    const onEveryTurn = (command: ClockCommand) =>
      Promise.all(turns.map(({ turn }) => turn.controlClock(command)));
    const clocks = () => clinicalMinutes(turns.map(({ turn }) => turn));

    await onEveryTurn({ accion: 'avanzar', hasta: `2026-12-16T${from}` });
    const watching = new AbortController();
    const streams = screens
      ? turns.map(({ client, turn }) => watch(client, turn, url, watching.signal))
      : [];
    await onEveryTurn({ accion: 'reproducir', velocidad: speed });
    const before = await clocks();
    const start = performance.now();
    loop.reset();
    const waits = await repeatUntil(
      () => performance.now() - start > PLAYBACK_MS,
      () => probe.board(),
    );
    const { p50, p99, max } = await loop.read();
    const seconds = (performance.now() - start) / 1_000;
    const after = await clocks();
    await onEveryTurn({ accion: 'pausar' });
    watching.abort();
    const received = (await Promise.all(streams)).reduce((total, bytes) => total + bytes, 0);
    const slowest = Math.min(...after.map((minutes, index) => minutes - (before[index] ?? 0)));

    print(
      `${turns.length} turnos a ${speed} min/s, ${screens ? 'una pantalla en cada uno' : 'sin pantallas'}, ${seconds.toFixed(0)} s:`,
    );
    print(`  atraso del ciclo de eventos: p50 ${ms(p50)}, p99 ${ms(p99)}, máximo ${ms(max)}`);
    print(`  GET /tablero mientras tanto: ${summary(waits)}`);
    print(`  reloj más lento: avanzó ${slowest} de ${(speed * seconds).toFixed(0)} minutos`);
    if (screens) print(`  enviado a las pantallas: ${kb(received / seconds)} por segundo`);
  }
}

const clinicalMinutes = (turns: readonly Turn[]) =>
  Promise.all(
    turns.map(async (turn) => Date.parse(`${(await turn.board()).reloj.hora}Z`) / 60_000),
  );

type LoopMeter = ReturnType<typeof loopMeter>;

function loopMeter(child: ChildProcess) {
  return {
    reset: () => void child.send('reset'),
    async read(): Promise<LoopDelay> {
      child.send('read');
      const [delay] = await once(child, 'message');
      return delay;
    },
  };
}

const startedAt = performance.now();
const directory = mkdtempSync(join(tmpdir(), 'urgencia-medicion-'));
// Camas en su propio proceso, como en su contenedor: lo que guarda no puede detener al tablero.
const beds = spawn(process.execPath, [
  fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url)),
  '--port=0',
  '--time-scale=0.1',
  `--database=${join(directory, 'camas.sqlite')}`,
]);
const bedsExited = once(beds, 'exit');
const [started] = await Promise.race([
  once(beds.stdout, 'data'),
  bedsExited.then(() => Promise.reject(new Error('El sistema de camas no partió.'))),
]);
const child = fork(fileURLToPath(new URL('./measured-service.ts', import.meta.url)), [
  join(directory, 'urgencia.sqlite'),
  String(started).trim().split(' ').at(-1) ?? '',
  fileURLToPath(new URL('../fixtures/eventos.jsonl', import.meta.url)),
]);
const exited = once(child, 'exit');
try {
  const url = await Promise.race([
    once(child, 'message').then(([address]) => String(address)),
    exited.then(() => Promise.reject(new Error('El servicio no partió.'))),
  ]);
  const loop = loopMeter(child);
  print(`Node ${process.version}, ${cpus()[0]?.model.trim()}, ${cpus().length} núcleos`);
  await measureBoard(url);
  await measureTransactions(url);
  await measureBatch(url, loop);
  await measureRunningTurns(url, loop);
  child.send('close');
  await exited;
  print(`Duración total: ${((performance.now() - startedAt) / 1_000).toFixed(0)} s`);
} finally {
  child.kill();
  beds.kill();
  await Promise.all([exited, bedsExited]);
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}
