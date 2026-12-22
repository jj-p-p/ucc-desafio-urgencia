import type { ServerResponse } from 'node:http';
import { ApplicationError } from '../application/errors.ts';
import { LIMITS } from '../application/limits.ts';
import type { Application } from '../application/ports.ts';
import { API_PREFIX, type EventReceipt, type HealthResponse } from '../contract.ts';
import type { BoardStreams } from './board-stream.ts';
import type { OriginLimit } from './origin-limit.ts';
import type { BodyFormat } from './request.ts';

export interface Reply {
  readonly status: number;
  /** Se envía como JSON; sin él, la respuesta va vacía. */
  readonly body?: unknown;
}

export interface Call {
  /** Primer segmento variable de la ruta; vacío si no tiene. */
  readonly turnId: string;
  /** Segundo segmento variable: paciente o clave. */
  readonly id: string;
  readonly query: URLSearchParams;
  /** JSON ya leído, o el texto si la ruta recibe JSON Lines. */
  readonly body: unknown;
  readonly origin: string;
  readonly response: ServerResponse;
}

export interface Route {
  readonly method: string;
  /** Los segmentos variables empiezan con dos puntos. */
  readonly path: string;
  /** Si falta, el cuerpo se ignora. */
  readonly accepts?: BodyFormat;
  /** Null si la ruta se hizo cargo de la respuesta. */
  run(call: Call): Reply | null | Promise<Reply>;
}

const TURN = `${API_PREFIX}/turnos/:turno`;

const JSON_BODY: BodyFormat = {
  contentType: 'application/json',
  maxBytes: LIMITS.maxBodyBytes,
  parse(text) {
    try {
      return JSON.parse(text);
    } catch {
      throw new ApplicationError('solicitud_invalida', 'El cuerpo no es JSON válido.');
    }
  },
};

const LINES_BODY: BodyFormat = {
  contentType: 'application/x-ndjson',
  maxBytes: LIMITS.maxBatchBytes,
  tooBigText: 'No se cargó el archivo: es demasiado grande. Divídelo en partes.',
  parse: (text) => text,
};

const RECEIPT_STATUS: Readonly<Record<EventReceipt['resultado'], number>> = {
  aceptado: 201,
  duplicado: 200,
  rechazado: 409,
};

type OrderName =
  | 'registerArrival'
  | 'registerTriage'
  | 'startCare'
  | 'endCare'
  | 'annul'
  | 'clarify'
  | 'confirmStay';

/** Las rutas de `src/contract.ts`, en el mismo orden. */
export function createRoutes(
  application: Application,
  streams: BoardStreams,
  newTurns: OriginLimit,
): readonly Route[] {
  const ok = (body: unknown): Reply => ({ status: 200, body });
  /** Orden del tablero: 201 si cambió algo, 200 si lo pedido ya era así. */
  const order = (path: string, name: OrderName): Route => ({
    method: 'POST',
    path: `${TURN}/${path}`,
    accepts: JSON_BODY,
    run({ turnId, id, body }) {
      const { isNew, response } = application[name](turnId, id, body);
      return { status: isNew ? 201 : 200, body: response };
    },
  });

  return [
    {
      method: 'GET',
      path: `${API_PREFIX}/salud`,
      run: () =>
        ok({ estado: 'ok', turnos_activos: application.activeTurns() } satisfies HealthResponse),
    },
    {
      method: 'POST',
      path: `${API_PREFIX}/turnos`,
      accepts: JSON_BODY,
      run({ body, origin, response }) {
        rejectOverLimit(newTurns, origin, response, tooManyTurnsText);
        const board = application.createTurn(body);
        newTurns.count(origin);
        return { status: 201, body: board };
      },
    },
    {
      method: 'DELETE',
      path: TURN,
      run({ turnId }) {
        application.removeTurn(turnId);
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      path: `${TURN}/tablero`,
      run: ({ turnId }) => ok(application.board(turnId)),
    },
    {
      method: 'GET',
      path: `${TURN}/stream`,
      run({ turnId, response }) {
        streams.open(turnId, response);
        return null;
      },
    },
    {
      method: 'GET',
      path: `${TURN}/cola`,
      run: ({ turnId, query }) => ok(application.queue(turnId, query.get('corte') ?? undefined)),
    },
    {
      method: 'POST',
      path: `${TURN}/eventos`,
      accepts: JSON_BODY,
      run({ turnId, body }) {
        const receipt = application.receive(turnId, body);
        return { status: RECEIPT_STATUS[receipt.resultado], body: receipt };
      },
    },
    {
      method: 'POST',
      path: `${TURN}/eventos/lote`,
      accepts: LINES_BODY,
      run: async ({ turnId, body }) => ok(await application.receiveBatch(turnId, body as string)),
    },
    {
      method: 'GET',
      path: `${TURN}/pacientes/:paciente`,
      run: ({ turnId, id }) => ok(application.patient(turnId, id)),
    },
    order('pacientes/:paciente/llegada', 'registerArrival'),
    order('pacientes/:paciente/triage', 'registerTriage'),
    order('pacientes/:paciente/atencion', 'startCare'),
    order('pacientes/:paciente/salida', 'endCare'),
    order('eventos/:evento/anulacion', 'annul'),
    order('pacientes/:paciente/aclaracion', 'clarify'),
    order('pacientes/:paciente/permanencia', 'confirmStay'),
    {
      method: 'POST',
      path: `${TURN}/pacientes/:paciente/asignacion`,
      run: ({ turnId, id }) => ({ status: 202, body: application.requestBox(turnId, id) }),
    },
    {
      method: 'POST',
      path: `${TURN}/asignaciones/:clave/cierre`,
      run: ({ turnId, id }) => ok(application.confirmRelease(turnId, id)),
    },
    {
      method: 'GET',
      path: `${TURN}/bitacora`,
      run({ turnId, query }) {
        const order = query.get('orden');
        if (order !== null && order !== 'desc') {
          throw new ApplicationError('solicitud_invalida', 'orden solo puede ser desc.');
        }
        const from = readInteger(query, 'desde', 0, Number.MAX_SAFE_INTEGER);
        const limit = readInteger(query, 'limite', 1, LIMITS.maxLogPage) ?? LIMITS.maxLogPage;
        return ok(
          order === 'desc'
            ? application.newestLog(turnId, from, limit)
            : application.log(turnId, from ?? 0, limit),
        );
      },
    },
    {
      method: 'GET',
      path: `${TURN}/metricas`,
      run: ({ turnId }) => ok(application.metrics(turnId)),
    },
    {
      method: 'GET',
      path: `${TURN}/relevo`,
      run: ({ turnId, query }) => ok(application.handover(turnId, query.get('desde') ?? undefined)),
    },
    {
      method: 'PUT',
      path: `${TURN}/reloj`,
      accepts: JSON_BODY,
      run: ({ turnId, body }) => ok(application.controlClock(turnId, body)),
    },
    {
      method: 'POST',
      path: `${TURN}/extension`,
      accepts: JSON_BODY,
      run({ turnId, body }) {
        const { isNew, board } = application.extend(turnId, body);
        return { status: isNew ? 201 : 200, body: board };
      },
    },
    {
      method: 'PUT',
      path: `${TURN}/simulador`,
      accepts: JSON_BODY,
      run: ({ turnId, body }) => ok(application.controlSimulator(turnId, body)),
    },
  ];
}

/** Valores de los segmentos variables, o null si la ruta es otra. */
export function matchPath(path: string, segments: readonly string[]): string[] | null {
  const expected = path.split('/').slice(1);
  if (expected.length !== segments.length) return null;
  const values: string[] = [];
  for (const [index, segment] of segments.entries()) {
    if (expected[index]?.startsWith(':') && segment !== '') values.push(segment);
    else if (expected[index] !== segment) return null;
  }
  return values;
}

export function rejectOverLimit(
  limit: OriginLimit,
  origin: string,
  response: ServerResponse,
  messageFor: (secondsToWait: number) => string,
): void {
  const seconds = limit.secondsToWait(origin);
  if (seconds === 0) return;
  response.setHeader('retry-after', seconds);
  throw new ApplicationError('demasiadas_solicitudes', messageFor(seconds));
}

function tooManyTurnsText(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return `Tu red abrió demasiados turnos. Intenta en ${minutes === 1 ? '1 minuto' : `${minutes} minutos`}.`;
}

function readInteger(
  query: URLSearchParams,
  name: string,
  min: number,
  max: number,
): number | null {
  const text = query.get(name);
  if (text === null) return null;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `desde ${min}` : `de ${min} a ${max}`;
    throw new ApplicationError('solicitud_invalida', `${name} debe ser un número entero ${range}.`);
  }
  return value;
}
