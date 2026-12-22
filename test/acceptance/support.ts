import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import type { AlertView, IncomingEvent, LogEntryView, QueueRow } from '../../src/contract.ts';
import { drawAttempt } from '../../src/simulator/draws.ts';
import { openSimulatorStore } from '../../src/simulator/store.ts';
import type { Draw } from '../../src/simulator/types.ts';
import { startSystems } from '../support/systems.ts';
import { type Client, createClient } from './client.ts';

export const EVENTS_FILE = fileURLToPath(new URL('../fixtures/eventos.jsonl', import.meta.url));

/** `at('11:05')` es esa hora del día de los datos. */
export const at = (time: string) => `2026-12-16T${time}`;

interface Files {
  readonly database: string;
  readonly simulatorDatabase: string;
}

/** Archivos propios de la prueba, que se borran al terminar. */
export function temporaryFiles(): Files {
  const directory = mkdtempSync(join(tmpdir(), 'urgencia-aceptacion-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
  return {
    database: join(directory, 'urgencia.sqlite'),
    simulatorDatabase: join(directory, 'camas.sqlite'),
  };
}

/** El servicio completo en un puerto libre. Se cierra al terminar la prueba. */
export async function openService(
  files: Files = { database: ':memory:', simulatorDatabase: ':memory:' },
  bedTimeScale = 0.2,
): Promise<Client> {
  const service = await startSystems({
    ...files,
    bedTimeScale,
    host: '127.0.0.1',
    port: 0,
    trustProxy: true,
    eventsFile: EVENTS_FILE,
  });
  onTestFinished(() => service.close());
  return createClient(service.url);
}

/** Un turno vacío desde las 06:00 y en pausa: su hora solo cambia con los eventos de la prueba. */
export async function pausedTurn(client: Client, seed = 1) {
  const turn = await client.createTurn({ datos: 'vacio', inicio: at('06:00'), semilla: seed });
  await turn.controlClock({ accion: 'pausar' });
  return turn;
}

/** Repite `check` hasta que devuelva algo. */
export async function until<T>(what: string, check: () => Promise<T | undefined>): Promise<T> {
  const deadline = performance.now() + 25_000;
  while (performance.now() < deadline) {
    const found = await check();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No ocurrió a tiempo: ${what}`);
}

// ---------------------------------------------------------------- Lecturas

export const arrival = (event_id: string, time: string, paciente_id: string): IncomingEvent => ({
  event_id,
  paciente_id,
  tipo: 'llegada',
  fecha_hora: at(time),
});

export const triage = (
  event_id: string,
  time: string,
  paciente_id: string,
  categoria: 1 | 2 | 3 | 4 | 5,
): IncomingEvent => ({ event_id, paciente_id, tipo: 'triage', fecha_hora: at(time), categoria });

/** Las columnas de los ejemplos oficiales. */
export const expectedColumns = ({ paciente_id, categoria_efectiva, escalada }: QueueRow) => ({
  paciente_id,
  categoria_efectiva,
  escalada,
});

/** Entradas que ninguna corrección posterior dejó sin efecto. */
export function inForce(log: readonly LogEntryView[]): LogEntryView[] {
  const corrected = new Set(log.map(({ corrige }) => corrige));
  return log.filter(({ secuencia }) => !corrected.has(secuencia));
}

export const alertsAbout = (alerts: readonly AlertView[], patientId: string) =>
  alerts
    .filter(({ paciente_id }) => paciente_id === patientId)
    .map(({ tipo, nivel, vigente }) => ({ tipo, nivel, vigente }));

// ---------------------------------------------------------------- Sistema de camas

/** Lo que el sistema de camas dice haber asignado, leído de su propio archivo. */
export function bedSystemAssignments({ simulatorDatabase }: Files, turnId: string) {
  const store = openSimulatorStore(simulatorDatabase);
  try {
    return store.assignments(turnId);
  } finally {
    store.close();
  }
}

export type Luck = 'no_disponible' | 'respuesta_perdida' | 'asignado';

/** Con holgura respecto del límite de 3 segundos, para que un equipo cargado no cambie el caso. */
const LUCK: Record<Luck, (draw: Draw) => boolean> = {
  no_disponible: ({ latencyMs, fails }) => fails && latencyMs < 1_500,
  /** Reserva el box, pero la respuesta llega después del límite. */
  respuesta_perdida: ({ latencyMs, fails }) => !fails && latencyMs > 4_500,
  asignado: ({ latencyMs, fails }) => !fails && latencyMs < 1_500,
};

/** El box reservado, apenas el sistema de camas lo anota: la respuesta puede no haber llegado. */
export const firstReservation = (files: Files, turnId: string) =>
  until('el sistema de camas reservó', async () => bedSystemAssignments(files, turnId)[0]);

/** Busca una semilla con la que los intentos de `key` salgan, en orden, como se pide. */
export function seedFor(key: string, ...plan: Luck[]): number {
  for (let seed = 1; seed < 10_000_000; seed++) {
    if (plan.every((wanted, index) => LUCK[wanted](drawAttempt(seed, key, index + 1)))) return seed;
  }
  throw new Error(`Ninguna semilla da ${plan.join(', ')}`);
}
