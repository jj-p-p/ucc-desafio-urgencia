/**
 * Conector al sistema de camas. Lo implementa `src/beds/` y lo usa `src/application/`.
 * No conoce la cola ni el turno: solo pide un box con una clave y dice qué pasó.
 */

/** Tiempo del proceso. Nunca se mezcla con la hora clínica. */
export interface Timers {
  /** Milisegundos monotónicos. */
  now(): number;
  /** Ejecuta `task` una vez. Devuelve cómo cancelarla; cancelar dos veces no hace nada. */
  after(ms: number, task: () => void): () => void;
}

export interface BedRequest {
  readonly patientId: string;
  readonly key: string;
}

/** Respuesta HTTP ya leída. `body` es null si no era JSON. */
export interface TransportReply {
  readonly status: number;
  readonly body: unknown;
}

/** Solo mueve bytes: no reintenta, no interpreta y rechaza la promesa si se aborta. */
export interface BedTransport {
  assign(request: BedRequest, signal: AbortSignal): Promise<TransportReply>;
  list(signal: AbortSignal): Promise<TransportReply>;
}

export type AttemptNumber = 1 | 2 | 3;

export type AttemptOutcome =
  | { readonly kind: 'assigned'; readonly box: string }
  /** 408, 429 o cualquier 5xx: se puede reintentar. */
  | { readonly kind: 'unavailable'; readonly status: number }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'network' }
  /** Respuesta 2xx sin box válido o de otro paciente. No se sabe si asignó. */
  | { readonly kind: 'invalid_response' }
  /** Otro 4xx, o una redirección: repetir la misma solicitud no va a servir. */
  | { readonly kind: 'refused'; readonly status: number };

export type RoundOutcome =
  | { readonly kind: 'assigned'; readonly box: string; readonly attempts: AttemptNumber }
  /** Tres intentos sin respuesta útil. El box puede estar asignado al otro lado. */
  | { readonly kind: 'exhausted' }
  | { readonly kind: 'refused'; readonly status: number; readonly attempts: AttemptNumber }
  | { readonly kind: 'cancelled' };

/** El conector avisa cada paso para que la aplicación lo guarde. Son síncronos. */
export interface RoundObserver {
  /** Se llama antes de enviar. Si lanza, el intento no se envía. */
  attemptStarted(attempt: AttemptNumber): void;
  attemptFinished(attempt: AttemptNumber, outcome: AttemptOutcome, elapsedMs: number): void;
}

export type LookupOutcome =
  /** `box` es null si el sistema de camas no tiene esa clave. */
  { readonly kind: 'found'; readonly box: string | null } | { readonly kind: 'unavailable' };

/** `createBedConnector(options): BedConnector` en src/beds/connector.ts. */
export interface BedConnector {
  /**
   * Una ronda: hasta 3 intentos con la misma clave. Nunca rechaza la promesa por una falla del
   * sistema de camas. Al abortar corta el intento en curso y termina en `cancelled`.
   */
  requestBox(
    request: BedRequest,
    observer: RoundObserver,
    signal: AbortSignal,
  ): Promise<RoundOutcome>;
  /** `GET /estado`, un intento con el mismo límite de tiempo. */
  lookup(key: string, signal: AbortSignal): Promise<LookupOutcome>;
}

export interface BedConnectorOptions {
  readonly transport: BedTransport;
  readonly timers: Timers;
  /** Entre 0 y 1. Solo varía las pausas entre intentos. */
  readonly random: () => number;
  /** Multiplica límite y pausas. Debe ser la misma escala del simulador. */
  readonly timeScale: number;
}

/** Valores en tiempo real, antes de aplicar la escala. */
export const BED_POLICY = {
  attemptsPerRound: 3,
  /** Incluye la lectura del cuerpo. */
  attemptTimeoutMs: 3_000,
  /** Pausa base antes de los intentos 2 y 3; se le suma hasta un 50 % al azar. */
  retryDelaysMs: [250, 500],
} as const;
