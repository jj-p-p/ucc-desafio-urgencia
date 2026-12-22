import { mkdtempSync, rmSync } from 'node:fs';
import { type IncomingHttpHeaders, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { type BedSystemControl, createBedSystemControl } from '../../src/bed-system-control.ts';
import { drawAttempt } from '../../src/simulator/draws.ts';
import { startSimulator } from '../../src/simulator/server.ts';
import type { Draw, RunningSimulator, SimulatorOptions } from '../../src/simulator/types.ts';

export const SEED = 7;

/** Simulador en un puerto libre, y cómo controlarlo. Se cierra al terminar la prueba. */
export async function runSimulator(
  options: Partial<SimulatorOptions> = {},
): Promise<RunningSimulator & BedSystemControl> {
  const simulator = await startSimulator({
    seed: SEED,
    timeScale: 1,
    database: ':memory:',
    host: '127.0.0.1',
    port: 0,
    ...options,
  });
  onTestFinished(() => simulator.close());
  return { ...simulator, ...createBedSystemControl(simulator.url) };
}

/** Carpeta temporal que se borra al final. En Windows falla si quedó un archivo abierto. */
export function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'camas-'));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  return directory;
}

/** Busca una clave cuyos primeros intentos tengan la suerte pedida, en orden. */
export function keyWith(seed: number, ...wanted: Array<(draw: Draw) => boolean>): string {
  for (let number = 1; number < 200_000; number++) {
    const key = `clave-${number}`;
    if (wanted.every((matches, index) => matches(drawAttempt(seed, key, index + 1)))) return key;
  }
  throw new Error('Ninguna clave tiene esa suerte.');
}

export const succeeds = (draw: Draw) => !draw.fails;
export const fails = (draw: Draw) => draw.fails;

/** Espera un efecto de la red sin fijar un plazo: si nunca ocurre, vence la prueba. */
export async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await condition())) await new Promise((resolve) => setImmediate(resolve));
}

export interface HttpReply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

/** Usa `node:http` y no `fetch`, que programa sus propios temporizadores en el reloj simulado. */
export function send(
  method: string,
  url: string,
  body?: string,
  signal?: AbortSignal,
): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method, agent: false, ...(signal && { signal }) }, (reply) => {
      let text = '';
      reply.setEncoding('utf8');
      reply.on('data', (chunk: string) => {
        text += chunk;
      });
      reply.on('error', reject);
      reply.on('end', () =>
        resolve({ status: reply.statusCode ?? 0, headers: reply.headers, body: JSON.parse(text) }),
      );
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

export function assign(base: string, key: string, patientId = 'PAC-201', signal?: AbortSignal) {
  return send(
    'POST',
    `${base}/asignar`,
    JSON.stringify({ paciente_id: patientId, clave: key }),
    signal,
  );
}

export async function assignments(base: string): Promise<unknown> {
  const reply = await send('GET', `${base}/estado`);
  return (reply.body as { asignaciones: unknown }).asignaciones;
}
