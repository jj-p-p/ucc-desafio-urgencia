import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApplication } from './application/application.ts';
import type { ApplicationDependencies } from './application/ports.ts';
import { createBedGateway } from './bed-gateway.ts';
import { systemTimers } from './beds/timers.ts';
import type { ServiceConfig } from './config.ts';
import { parser } from './domain/parse.ts';
import type { ClinicalEvent } from './domain/types.ts';
import { startHttp } from './http/server.ts';
import { loadStaticFiles } from './http/static-files.ts';
import { sharePatientMovements } from './patient-movements.ts';
import { openStore } from './persistence/store.ts';
import { startSimulator } from './simulator/server.ts';

export interface RunningService {
  /** Por ejemplo `http://127.0.0.1:8080`, sin barra final. */
  readonly url: string;
  close(): Promise<void>;
}

/** Donde la deja `pnpm build`. */
const WEB_DIRECTORY = fileURLToPath(new URL('../dist/web', import.meta.url));

/** Arma el servicio completo. Si una parte no puede partir, cierra las anteriores y lanza. */
export async function startService(config: ServiceConfig): Promise<RunningService> {
  // Se cierran en orden inverso: primero HTTP, para que nadie use una aplicación ya cerrada.
  await using starting = new AsyncDisposableStack();

  const officialEvents = await opening('la jornada de ejemplo', config.eventsFile, readEvents);
  const store = await opening('el diario', config.database, openStore);
  starting.defer(() => store.close());

  const simulator = await opening(
    'el sistema de camas simulado',
    config.simulatorDatabase,
    (path) =>
      startSimulator({
        seed: 1,
        timeScale: config.bedTimeScale,
        database: path,
        host: '127.0.0.1',
        port: 0,
      }),
  );
  starting.defer(() => simulator.close());

  const movements = sharePatientMovements({ store, simulator, log });
  const application = createApplication({
    store: movements.store,
    timers: systemTimers,
    wallClock: () => new Date(),
    bootId: randomUUID(),
    newTurnId: () => randomBytes(16).toString('base64url'),
    newSeed: () => randomInt(1_000_000),
    newEventId: randomUUID,
    officialEvents,
    beds: createBedGateway({
      simulator,
      movements,
      timers: systemTimers,
      random: Math.random,
      timeScale: config.bedTimeScale,
    }),
    log,
  });
  starting.defer(() => application.close());

  const files = loadStaticFiles(WEB_DIRECTORY);
  if (files.size === 0) log('La web no está construida: falta «pnpm build». Solo responde el API.');
  const http = await startHttp({
    application,
    timers: systemTimers,
    log,
    files,
    host: config.host,
    port: config.port,
    trustProxy: config.trustProxy,
  });
  starting.defer(() => http.close());

  const running = starting.move();
  let closing: Promise<void> | undefined;
  return {
    url: http.url,
    close() {
      closing ??= running.disposeAsync();
      return closing;
    },
  };
}

/** Los errores del sistema y de SQLite no siempre dicen de qué archivo son. */
async function opening<T>(
  what: string,
  path: string,
  open: (path: string) => T | Promise<T>,
): Promise<T> {
  try {
    return await open(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : error;
    throw new Error(`No se pudo abrir ${what} (${path}): ${reason}`, { cause: error });
  }
}

function readEvents(path: string): ClinicalEvent[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line, index) => {
      if (line.trim() === '') return [];
      const parsed = parser.parseEvent(parseJson(line));
      if (parsed.ok) return [parsed.value];
      throw new Error(`línea ${index + 1}: ${parsed.issues.join('; ')}.`);
    });
}

/** Null si no es JSON; el dominio lo rechaza igual que a cualquier otra cosa que no sea un evento. */
function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Una línea JSON por aviso, en la salida de errores. */
const log: ApplicationDependencies['log'] = (message, data) => {
  process.stderr.write(`${JSON.stringify({ hora: new Date(), mensaje: message, ...data })}\n`);
};
