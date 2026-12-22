import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drawAttempt } from './draws.ts';
import { openSimulatorStore, type SimulatorStore } from './store.ts';
import type { BoxUse, RunningSimulator, SimulatorOptions, StateBody } from './types.ts';

const MAIN_SPACE = 'principal';
const MAX_BODY_BYTES = 16_384;
const ROUTE = /^(?:\/espacios\/([^/]+))?\/(asignar|estado)$/;

interface Reply {
  readonly status: number;
  readonly body: StateBody | { paciente_id: string; box: string } | { error: string };
}

export interface AssignRequest {
  readonly patientId: string;
  readonly key: string;
}

function failure(status: number, error: string): Reply {
  return { status, body: { error } };
}

/**
 * Decide la respuesta de `POST /asignar` y cuánto demora. El box queda reservado aquí, antes de
 * esperar: por eso una respuesta que se pierde no significa que no haya box, y dos solicitudes
 * simultáneas con la misma clave reciben el mismo.
 */
export function receiveAssign(
  store: SimulatorStore,
  space: {
    readonly id: string;
    readonly seed: number;
    readonly down: boolean;
    readonly use?: BoxUse;
  },
  { patientId, key }: AssignRequest,
): { readonly reply: Reply; readonly latencyMs: number } {
  const attempt = store.registerAttempt(space.id, key, patientId);
  if (attempt === null) {
    return { reply: failure(409, 'La clave ya se usó con otro paciente.'), latencyMs: 0 };
  }
  const { latencyMs, fails } = drawAttempt(space.seed, key, attempt);
  if (space.down || fails) {
    return { reply: failure(503, 'Sistema de camas no disponible.'), latencyMs };
  }
  const box = store.reserve(space.id, key, space.use);
  return { reply: { status: 200, body: { paciente_id: patientId, box } }, latencyMs };
}

function parseRoute(url: string): { space: string; action: string } | null {
  const match = ROUTE.exec(url.split('?', 1)[0] ?? '');
  const action = match?.[2];
  if (!action) return null;
  try {
    return { space: decodeURIComponent(match[1] ?? MAIN_SPACE), action };
  } catch {
    return null;
  }
}

/** Null si supera el tope. */
async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseAssign(text: string): AssignRequest | null {
  try {
    const { paciente_id: patientId, clave: key } = JSON.parse(text);
    if (typeof patientId !== 'string' || typeof key !== 'string') return null;
    return patientId !== '' && key !== '' ? { patientId, key } : null;
  } catch {
    return null;
  }
}

function send(response: ServerResponse, { status, body }: Reply): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export async function startSimulator(options: SimulatorOptions): Promise<RunningSimulator> {
  const store = openSimulatorStore(options.database);
  store.createSpace(MAIN_SPACE, options.seed);
  // No se guarda: tras un reinicio, quien provocó la caída la vuelve a indicar.
  const down = new Set<string>();
  const boxUse = new Map<string, BoxUse>();
  const waiting = new Set<NodeJS.Timeout>();

  function sendAfter(ms: number, response: ServerResponse, reply: Reply): void {
    const timer = setTimeout(() => send(response, reply), ms * options.timeScale);
    waiting.add(timer);
    // Ocurre al terminar de responder y también si el cliente corta antes.
    response.on('close', () => {
      clearTimeout(timer);
      waiting.delete(timer);
    });
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const route = parseRoute(request.url ?? '');
    if (!route || store.seedOf(route.space) === null) {
      send(response, failure(404, 'No existe.'));
      return;
    }
    const method = route.action === 'asignar' ? 'POST' : 'GET';
    if (request.method !== method) {
      response.setHeader('allow', method);
      send(response, failure(405, 'Método no permitido.'));
      return;
    }

    if (route.action === 'estado') {
      const reply = down.has(route.space)
        ? failure(503, 'Sistema de camas no disponible.')
        : { status: 200, body: { asignaciones: store.assignments(route.space) } };
      send(response, reply);
      return;
    }

    const text = await readBody(request);
    if (text === null) {
      response.setHeader('connection', 'close');
      send(response, failure(413, 'El cuerpo es demasiado grande.'));
      return;
    }
    const assign = parseAssign(text);
    if (!assign) {
      send(response, failure(400, 'Se espera {"paciente_id", "clave"} con textos no vacíos.'));
      return;
    }
    // El espacio pudo eliminarse mientras llegaba el cuerpo.
    const seed = store.seedOf(route.space);
    if (seed === null) {
      send(response, failure(404, 'No existe.'));
      return;
    }
    const use = boxUse.get(route.space);
    const space = { id: route.space, seed, down: down.has(route.space), ...(use && { use }) };
    const { reply, latencyMs } = receiveAssign(store, space, assign);
    sendAfter(latencyMs, response, reply);
  }

  const server = createServer((request, response) => {
    // Falla si el cliente corta mientras envía; ya no hay a quién responder.
    handle(request, response).catch(() => response.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, resolve);
  }).catch((error: unknown) => {
    store.close();
    throw error;
  });
  const { port } = server.address() as AddressInfo;
  // En una URL, una dirección IPv6 va entre corchetes.
  const host = options.host.includes(':') ? `[${options.host}]` : options.host;

  async function shutDown(): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    // El servidor puede darse por cerrado antes de que cada respuesta se entere.
    for (const timer of waiting) clearTimeout(timer);
    await closed;
    store.close();
  }
  let closing: Promise<void> | undefined;

  return {
    url: `http://${host}:${port}`,
    createSpace: (id, seed) => store.createSpace(id, seed),
    removeSpace(id) {
      store.removeSpace(id);
      down.delete(id);
      boxUse.delete(id);
    },
    setDown(id, isDown) {
      if (store.seedOf(id) === null) throw new Error('El espacio no existe.');
      if (isDown) down.add(id);
      else down.delete(id);
    },
    isDown: (id) => down.has(id),
    setBoxUse(id, use) {
      boxUse.set(id, use);
    },
    close() {
      closing ??= shutDown();
      return closing;
    },
  };
}
