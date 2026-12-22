import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drawAttempt } from './draws.ts';
import { openSimulatorStore, type SimulatorStore, type Space } from './store.ts';
import type {
  HeardBody,
  Movement,
  RunningSimulator,
  SimulatorOptions,
  StateBody,
} from './types.ts';

const MAIN_SPACE = 'principal';
const MAX_BODY_BYTES = 16_384;
const ROUTE = /^(?:\/espacios\/([^/]+))?\/(asignar|estado)$/;
/** Órdenes de la demostración, fuera del contrato. El espacio principal no las recibe. */
const CONTROL = /^\/espacios\/([^/]+)(\/movimientos)?$/;

interface Reply {
  readonly status: number;
  readonly body: StateBody | HeardBody | { paciente_id: string; box: string } | { error: string };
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
  space: Space,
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
  const box = store.reserve(space.id, key);
  return { reply: { status: 200, body: { paciente_id: patientId, box } }, latencyMs };
}

function parseRoute(url: string): { space: string; action: string } | null {
  const match = ROUTE.exec(url.split('?', 1)[0] ?? '');
  const action = match?.[2];
  const space = decode(match?.[1] ?? MAIN_SPACE);
  return action && space !== null ? { space, action } : null;
}

/** Null si está mal codificado. */
function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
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

function parseSpace(text: string): { seed: number; isDown: boolean } | null {
  try {
    const { semilla: seed, caido: isDown } = JSON.parse(text);
    return Number.isFinite(seed) && typeof isDown === 'boolean' ? { seed, isDown } : null;
  } catch {
    return null;
  }
}

function parseMovements(text: string): Movement[] | null {
  try {
    const { movimientos: movements } = JSON.parse(text);
    return Array.isArray(movements) && movements.every(isMovement) ? movements : null;
  } catch {
    return null;
  }
}

function isMovement(value: unknown): value is Movement {
  const { sequence, id, kind, patientId, box, at } = Object(value);
  if (!Number.isSafeInteger(sequence) || typeof id !== 'string') return false;
  if (kind === 'annulled') return true;
  if (typeof patientId !== 'string' || !Number.isSafeInteger(at)) return false;
  return kind === 'left' || (kind === 'entered' && typeof box === 'string');
}

function send(response: ServerResponse, { status, body }: Reply): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export async function startSimulator(options: SimulatorOptions): Promise<RunningSimulator> {
  const store = openSimulatorStore(options.database);
  store.createSpace(MAIN_SPACE, options.seed);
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

  const heardReply = (id: string): Reply => ({
    status: 200,
    body: { ultimo_movimiento: store.lastHeard(id) ?? 0 },
  });

  /** Null si no es una de estas órdenes. */
  async function control(request: IncomingMessage, path: string): Promise<Reply | null> {
    const match = CONTROL.exec(path);
    if (!match?.[1]) return null;
    const id = decode(match[1]);
    if (id === null || id === MAIN_SPACE) return failure(404, 'No existe.');
    const { method } = request;
    const isMovements = match[2] !== undefined;
    if (!(isMovements ? ['POST'] : ['PUT', 'DELETE']).includes(method ?? '')) {
      return failure(405, 'Método no permitido.');
    }
    if (method === 'DELETE') {
      store.removeSpace(id);
      return { status: 200, body: { ultimo_movimiento: 0 } };
    }
    const text = await readBody(request);
    if (text === null) return failure(413, 'El cuerpo es demasiado grande.');
    if (isMovements) {
      const movements = parseMovements(text);
      if (!movements) return failure(400, 'Se espera {"movimientos"}.');
      const known = store.spaceOf(id);
      if (!known) return failure(404, 'No existe.');
      if (known.down) return failure(503, 'Sistema de camas no disponible.');
      store.hear(id, movements);
      return heardReply(id);
    }
    const space = parseSpace(text);
    if (!space) return failure(400, 'Se espera {"semilla", "caido"}.');
    store.createSpace(id, space.seed);
    store.setDown(id, space.isDown);
    return heardReply(id);
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const controlled = await control(request, request.url ?? '');
    if (controlled) {
      send(response, controlled);
      return;
    }
    const route = parseRoute(request.url ?? '');
    const known = route && store.spaceOf(route.space);
    if (!known) {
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
      const reply = known.down
        ? failure(503, 'Sistema de camas no disponible.')
        : { status: 200, body: { asignaciones: store.assignments(known.id) } };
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
    const space = store.spaceOf(route.space);
    if (!space) {
      send(response, failure(404, 'No existe.'));
      return;
    }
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
    close() {
      closing ??= shutDown();
      return closing;
    },
  };
}
