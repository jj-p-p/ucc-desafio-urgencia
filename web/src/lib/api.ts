import {
  API_PREFIX,
  type AssignmentView,
  type BatchReceipt,
  type Board,
  type ClockCommand,
  type CreateTurnRequest,
  type ErrorCode,
  type ErrorResponse,
  type EventReceipt,
  type IncomingEvent,
  type MetricsResponse,
  type PatientResponse,
  type SimulatorCommand,
  type SimulatorView,
  STREAM_BOARD_EVENT,
  STREAM_END_EVENT,
} from '../../../src/contract.ts';

const REQUEST_TIMEOUT_MS = 15_000;
/** Un lote cede el paso a los demás entre grupos, así que puede tardar más. */
const BATCH_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  readonly code: ErrorCode | 'sin_conexion' | 'respuesta_invalida';
  readonly retryAfterSeconds: number | null;

  constructor(code: ApiError['code'], message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Algo falló en esta pantalla. Recarga la página.';
  if (error.retryAfterSeconds === null) return error.message;
  return `${error.message} Intenta de nuevo en ${error.retryAfterSeconds} s.`;
}

function hasError(body: unknown): body is ErrorResponse {
  return typeof body === 'object' && body !== null && 'error' in body;
}

const noConnection = () => new ApiError('sin_conexion', 'No hay conexión con el servicio.');

function toApiError(body: unknown, response: Response): ApiError {
  if (!hasError(body)) {
    // Un 5xx sin nuestro formato lo responde un intermediario: el servicio no está.
    if (response.status >= 500) return noConnection();
    return new ApiError('respuesta_invalida', 'El servicio respondió algo inesperado.');
  }
  const { error } = body;
  const retryAfter = Number.parseInt(response.headers.get('Retry-After') ?? '', 10);
  return new ApiError(
    error.codigo,
    [error.mensaje, ...(error.detalles ?? [])].join(' '),
    Number.isNaN(retryAfter) ? null : retryAfter,
  );
}

export type Api = ReturnType<typeof createApi>;

export function createApi(fetcher: typeof fetch = (input, init) => fetch(input, init)) {
  async function call<T>(
    method: string,
    path: string,
    body?: string,
    contentType = 'application/json',
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    let response: Response;
    let parsed: unknown;
    try {
      response = await fetcher(API_PREFIX + path, {
        method,
        signal: AbortSignal.timeout(timeoutMs),
        ...(body !== undefined && { body, headers: { 'Content-Type': contentType } }),
      });
      parsed = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return null;
        throw error;
      });
    } catch {
      throw noConnection();
    }
    // Un evento rechazado llega con 409, pero trae su recibo: no es una falla de la solicitud.
    const isReceipt = response.status === 409 && !hasError(parsed);
    if (parsed !== null && (response.ok || isReceipt)) return parsed as T;
    throw toApiError(parsed, response);
  }

  const turn = (id: string) => `/turnos/${encodeURIComponent(id)}`;

  return {
    createTurn: (request: CreateTurnRequest) =>
      call<Board>('POST', '/turnos', JSON.stringify(request)),
    board: (id: string) => call<Board>('GET', `${turn(id)}/tablero`),
    sendEvent: (id: string, event: IncomingEvent) =>
      call<EventReceipt>('POST', `${turn(id)}/eventos`, JSON.stringify(event)),
    sendBatch: (id: string, lines: string) =>
      call<BatchReceipt>(
        'POST',
        `${turn(id)}/eventos/lote`,
        lines,
        'application/x-ndjson',
        BATCH_TIMEOUT_MS,
      ),
    patient: (id: string, patientId: string) =>
      call<PatientResponse>('GET', `${turn(id)}/pacientes/${encodeURIComponent(patientId)}`),
    requestBox: (id: string, patientId: string) =>
      call<AssignmentView>(
        'POST',
        `${turn(id)}/pacientes/${encodeURIComponent(patientId)}/asignacion`,
      ),
    confirmRelease: (id: string, key: string) =>
      call<AssignmentView>('POST', `${turn(id)}/asignaciones/${encodeURIComponent(key)}/cierre`),
    metrics: (id: string) => call<MetricsResponse>('GET', `${turn(id)}/metricas`),
    controlClock: (id: string, command: ClockCommand) =>
      call<Board>('PUT', `${turn(id)}/reloj`, JSON.stringify(command)),
    controlSimulator: (id: string, command: SimulatorCommand) =>
      call<SimulatorView>('PUT', `${turn(id)}/simulador`, JSON.stringify(command)),
  };
}

export interface StreamHandlers {
  onBoard(board: Board): void;
  /** El turno se eliminó o venció. */
  onEnd(): void;
  onLost(): void;
}

/**
 * Abre el stream y devuelve cómo cerrarlo. Ante cualquier corte lo cierra y avisa: el navegador
 * reconecta solo en algunos casos y no dice si el turno todavía existe.
 */
export function openStream(
  turnId: string,
  handlers: StreamHandlers,
  Source: typeof EventSource = EventSource,
): () => void {
  const source = new Source(`${API_PREFIX}/turnos/${encodeURIComponent(turnId)}/stream`);
  source.addEventListener(STREAM_BOARD_EVENT, (message) => {
    handlers.onBoard(JSON.parse(message.data) as Board);
  });
  source.addEventListener(STREAM_END_EVENT, () => {
    source.close();
    handlers.onEnd();
  });
  source.addEventListener('error', () => {
    source.close();
    handlers.onLost();
  });
  return () => source.close();
}
