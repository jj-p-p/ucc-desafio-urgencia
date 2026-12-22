import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApplicationError, CLOSING_TEXT } from '../application/errors.ts';
import { LIMITS } from '../application/limits.ts';
import type { Application, ApplicationDependencies } from '../application/ports.ts';
import { ERROR_STATUS, type ErrorResponse } from '../contract.ts';
import { createBoardStreams } from './board-stream.ts';
import { createOriginLimit } from './origin-limit.ts';
import { originOf, readBody, splitUrl } from './request.ts';
import { createRoutes, matchPath, type Reply, rejectOverLimit } from './routes.ts';
import { type StaticFile, sendFile } from './static-files.ts';

export interface HttpOptions {
  readonly application: Application;
  readonly timers: ApplicationDependencies['timers'];
  readonly log: ApplicationDependencies['log'];
  /** Archivos de la web por dirección, desde `loadStaticFiles`. */
  readonly files: ReadonlyMap<string, StaticFile>;
  readonly host: string;
  /** 0 elige un puerto libre. */
  readonly port: number;
  /** Toma el origen de `X-Forwarded-For`. Solo si un intermediario propio la escribe. */
  readonly trustProxy: boolean;
}

export interface RunningHttp {
  /** Por ejemplo `http://127.0.0.1:8080`, sin barra final. */
  readonly url: string;
  close(): Promise<void>;
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
};

/** Espera sugerida cuando quien lanza el error no sabe cuánto falta. */
const RETRY_AFTER_S = 30;

const TOO_MANY_TEXT = 'Tu red envió demasiado a la vez. Intenta otra vez en unos segundos.';
const FAILED_TEXT = 'Algo falló en la aplicación. Intenta otra vez.';
/** Fallas que no dependen de lo pedido: a quien envió una orden le importa saber que no quedó. */
const GENERAL_TEXTS: ReadonlySet<string> = new Set([TOO_MANY_TEXT, FAILED_TEXT, CLOSING_TEXT]);
/** Al cerrar, plazo para terminar lo que está en curso. Quien detenga el proceso debe esperar más. */
const SHUTDOWN_GRACE_MS = 5_000;

export async function startHttp(options: HttpOptions): Promise<RunningHttp> {
  const { application, timers, files } = options;
  const streams = createBoardStreams(application, timers);
  const now = () => timers.now();
  const requests = createOriginLimit(LIMITS.requestsPerOriginPerMinute, 60_000, now);
  const newTurns = createOriginLimit(LIMITS.turnsPerOriginPerHour, 3_600_000, now);
  const routes = createRoutes(application, streams, newTurns);

  /** `/boxes` y las demás vistas son la misma página, que lee su dirección. */
  function pageFor(segments: readonly string[]): StaticFile | undefined {
    const isPage = !/^(api|assets)$/.test(segments[0] ?? '') && !segments.join().includes('.');
    return isPage ? files.get('/index.html') : undefined;
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);

    const { segments, query } = splitUrl(request.url ?? '');
    const matches = routes.flatMap((route) => {
      const values = matchPath(route.path, segments);
      return values ? [{ route, values }] : [];
    });
    const file =
      matches.length === 0 ? (files.get(`/${segments.join('/')}`) ?? pageFor(segments)) : undefined;

    // La página ya está en memoria y no se cuenta: así puede abrir y explicar que hay que esperar.
    const origin = originOf(request, options.trustProxy);
    if (!file) {
      rejectOverLimit(requests, origin, response, () => TOO_MANY_TEXT);
      requests.count(origin);
    }

    if (matches.length === 0) {
      if (!file) throw new ApplicationError('no_encontrado', 'Esa dirección no existe.');
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        throw methodNotAllowed(response, ['GET', 'HEAD']);
      }
      sendFile(request, response, file);
      return;
    }

    const match = matches.find(({ route }) => route.method === request.method);
    if (!match) {
      throw methodNotAllowed(
        response,
        matches.map(({ route }) => route.method),
      );
    }
    const { route, values } = match;
    const [turnId = '', id = ''] = values;
    try {
      const body = route.accepts && (await readBody(request, route.accepts));
      const reply = await route.run({ turnId, id, query, body, origin, response });
      if (reply) sendReply(response, reply);
    } catch (error) {
      throw isExpected(error)
        ? error
        : reportInternal(error, { metodo: route.method, ruta: route.path }, turnId);
    }
  }

  function sendReply(response: ServerResponse, { status, body }: Reply): void {
    // Durante el cierre, una conexión que quede abierta sin uso lo atrasaría.
    if (!server.listening) response.setHeader('connection', 'close');
    response.statusCode = status;
    response.setHeader('cache-control', 'no-store');
    if (body === undefined) {
      response.end();
      return;
    }
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  }

  function sendError(response: ServerResponse, { code, message, details }: ApplicationError): void {
    const status = ERROR_STATUS[code];
    if ((status === 429 || status === 503) && !response.hasHeader('retry-after')) {
      response.setHeader('retry-after', RETRY_AFTER_S);
    }
    const body: ErrorResponse = {
      error: {
        codigo: code,
        mensaje: message,
        ...(details.length > 0 && { detalles: [...details] }),
      },
    };
    sendReply(response, { status, body });
  }

  /**
   * Deja el detalle en el registro, sin el identificador del turno, que da acceso a él. Conserva la
   * frase si la aplicación ya eligió una.
   */
  function reportInternal(
    error: unknown,
    place: Record<string, string> = {},
    turnId = '',
  ): ApplicationError {
    const reason = error instanceof ApplicationError ? error.cause : error;
    const text = String(reason instanceof Error ? reason.stack : reason);
    options.log('Error interno al responder', {
      ...place,
      error: turnId === '' ? text : text.replaceAll(turnId, ':turno'),
    });
    if (error instanceof ApplicationError) return error;
    return new ApplicationError('error_interno', FAILED_TEXT);
  }

  const server = createServer(
    {
      requestTimeout: LIMITS.requestTimeoutMs,
      // Cada cuánto busca Node las solicitudes vencidas; si no se indica, son 30 s.
      connectionsCheckingInterval: LIMITS.requestTimeoutMs / 10,
    },
    (request, response) => {
      // Quien pide y no lee retendría la conexión y la respuesta en memoria sin límite. El aviso
      // también llega si es el servicio quien demora: ahí no hay nada pendiente de leer.
      response.setTimeout(LIMITS.streamHeartbeatMs, () => {
        if (response.socket?.writableLength) response.destroy();
      });
      handle(request, response).catch((error: unknown) => {
        const known = error instanceof ApplicationError ? error : reportInternal(error);
        const isRead = request.method === 'GET' || request.method === 'HEAD';
        sendError(response, isRead ? known : notSaved(known));
      });
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      const reason =
        error.code === 'EADDRINUSE' ? 'otro programa ya usa ese puerto' : error.message;
      error.message = `No se pudo escuchar en ${options.host}:${options.port}: ${reason}`;
      reject(error);
    });
    server.listen(options.port, options.host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  // En una URL, una dirección IPv6 va entre corchetes.
  const host = options.host.includes(':') ? `[${options.host}]` : options.host;

  async function shutDown(): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    streams.closeAll();
    const cancel = timers.after(SHUTDOWN_GRACE_MS, () => server.closeAllConnections());
    await closed;
    cancel();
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

/** Una falla interna con su propia frase trae la causa, que se anota en el registro. */
function isExpected(error: unknown): error is ApplicationError {
  return error instanceof ApplicationError && error.cause === undefined;
}

function notSaved(error: ApplicationError): ApplicationError {
  const { code, message } = error;
  if (!GENERAL_TEXTS.has(message)) return error;
  const text = `No se guardó: ${message.charAt(0).toLowerCase()}${message.slice(1)}`;
  return new ApplicationError(code, text);
}

function methodNotAllowed(response: ServerResponse, allowed: readonly string[]): ApplicationError {
  response.setHeader('allow', allowed.join(', '));
  return new ApplicationError('metodo_no_permitido', `Usa ${allowed.join(' o ')}.`);
}
