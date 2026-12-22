/**
 * Fronteras de la capa de aplicación.
 * - `Application` la implementa src/application y la usa src/http.
 * - `Store` lo implementa src/persistence y lo usa src/application.
 */

import type { BedConnector, Timers } from '../beds/types.ts';
import type {
  AnnulmentReason,
  AssignmentView,
  AttemptResult,
  BatchReceipt,
  Board,
  ClockSpeed,
  CreateTurnRequest,
  EventReceipt,
  HandoverResponse,
  Instant,
  LogResponse,
  LogType,
  MetricsResponse,
  OrderResponse,
  PatientResponse,
  QueueResponse,
  SimulatorView,
} from '../contract.ts';
import type { AssignmentState, ClinicalEvent, Minute } from '../domain/types.ts';

// ---------------------------------------------------------------- Aplicación

/**
 * Casos de uso. Reciben entradas sin validar (`unknown`) y lanzan `ApplicationError`.
 *
 * Cada método que cambia estado es síncrono: calcula, guarda en una transacción y recién entonces
 * publica. Node no intercala otra solicitud en medio, así que no hacen falta bloqueos. La excepción
 * es `receiveBatch`, que cede el control entre grupos; cada grupo sí es una transacción.
 */
export interface Application {
  createTurn(request: unknown): Board;
  removeTurn(turnId: string): void;
  board(turnId: string): Board;
  /** Sin `cutoff` usa la hora del turno. */
  queue(turnId: string, cutoff?: string): QueueResponse;
  receive(turnId: string, event: unknown): EventReceipt;
  /** Texto en JSON Lines. Nunca rechaza por el tope del turno: lo informa en `sin_procesar`. */
  receiveBatch(turnId: string, lines: string): Promise<BatchReceipt>;
  patient(turnId: string, patientId: string): PatientResponse;
  /** Lo que una persona dice en el tablero. El servicio pone el código y, si no viene, la hora. */
  registerArrival(turnId: string, patientId: string, order: unknown): OrderResult;
  registerTriage(turnId: string, patientId: string, order: unknown): OrderResult;
  startCare(turnId: string, patientId: string, order: unknown): OrderResult;
  endCare(turnId: string, patientId: string, order: unknown): OrderResult;
  annul(turnId: string, eventId: string, order: unknown): OrderResult;
  clarify(turnId: string, patientId: string, order: unknown): OrderResult;
  confirmStay(turnId: string, patientId: string, order: unknown): OrderResult;
  /** Guarda la solicitud y vuelve de inmediato; la ronda sigue en segundo plano. */
  requestBox(turnId: string, patientId: string): AssignmentView;
  confirmRelease(turnId: string, key: string): AssignmentView;
  log(turnId: string, after: number, limit: number): LogResponse;
  /** De la más nueva a la más antigua, todas anteriores a `before`. Sin él, las últimas. */
  newestLog(turnId: string, before: number | null, limit: number): LogResponse;
  metrics(turnId: string): MetricsResponse;
  /** Lo ocurrido después de `since`. Sin ella, en las últimas tres horas. */
  handover(turnId: string, since?: string): HandoverResponse;
  controlClock(turnId: string, command: unknown): Board;
  extend(turnId: string, order: unknown): { readonly isNew: boolean; readonly board: Board };
  controlSimulator(turnId: string, command: unknown): SimulatorView;
  /** Llama a `listener` con el tablero actual y luego con cada cambio. Devuelve cómo salir. */
  subscribe(turnId: string, listener: BoardListener): () => void;
  activeTurns(): number;
  /** Corta rondas y temporizadores. Lo que quede a medias se recupera al volver a partir. */
  close(): Promise<void>;
}

export interface OrderResult {
  /** Falso si lo pedido ya era así: no se registró nada. */
  readonly isNew: boolean;
  readonly response: OrderResponse;
}

export interface BoardListener {
  board(board: Board): void;
  /** El turno se eliminó o expiró. */
  ended(): void;
}

/** `createApplication(dependencies): Application` en src/application/application.ts. */
export interface ApplicationDependencies {
  readonly store: Store;
  readonly timers: Timers;
  readonly wallClock: () => Date;
  /** Distinto en cada inicio del servicio. Va en `Board.arranque`. */
  readonly bootId: string;
  /** Identificador aleatorio de al menos 128 bits, apto para una URL. */
  readonly newTurnId: () => string;
  readonly newSeed: () => number;
  /** Al azar y sin prefijo, para los eventos que se registran en el tablero. */
  readonly newEventId: () => string;
  /** Eventos de la jornada oficial, en el orden del archivo e incluidos los repetidos. */
  readonly officialEvents: readonly ClinicalEvent[];
  readonly beds: BedGateway;
  readonly log: (message: string, data?: Record<string, string | number | boolean>) => void;
}

export interface BoxUse {
  /** Box de cada persona en atención. Un nombre se repite si lo comparten. */
  readonly occupied: readonly string[];
  /** Claves de solicitudes cuyo box ya no espera a nadie. */
  readonly released: readonly string[];
}

/**
 * Lo que la aplicación necesita del sistema de camas de cada turno.
 * `createBedGateway(options): BedGateway` en src/bed-gateway.ts une conector y simulador.
 */
export interface BedGateway {
  /** Abrir dos veces devuelve el mismo conector. */
  open(turnId: string, seed: number): BedConnector;
  /** Cancela las rondas en curso y elimina el espacio del simulador. */
  close(turnId: string): void;
  /** Lanza si el turno no está abierto. */
  setDown(turnId: string, down: boolean): void;
  isDown(turnId: string): boolean;
  /**
   * Cuenta lo que pasa en los boxes. No es parte del contrato del sistema de camas: en un hospital lo
   * sabría por su cuenta.
   */
  setBoxUse(turnId: string, use: BoxUse): void;
  readonly timeScale: number;
}

// ---------------------------------------------------------------- Persistencia

/** Un turno simulado guarda también quién decide: no se puede cambiar después. */
export type TurnSource =
  | Exclude<CreateTurnRequest['datos'], 'simulada'>
  | `simulada:${NonNullable<CreateTurnRequest['decide']>}`;

export interface TurnRecord {
  readonly id: string;
  readonly source: TurnSource;
  readonly createdAt: Instant;
  readonly lastUsedAt: Instant;
  readonly startsAt: Minute;
  readonly clock: Minute;
  readonly speed: ClockSpeed;
  /**
   * En marcha a ritmo `real`: cuando eran las `since`, el turno marcaba `clock`. Permite recuperar
   * los minutos que pasaron con el servicio detenido. Null en pausa o a otra velocidad.
   */
  readonly realTime: { readonly since: Instant; readonly clock: Minute } | null;
  /** Eventos de la jornada oficial ya entregados. */
  readonly scriptPosition: number;
  readonly seed: number;
  readonly bedSystemDown: boolean;
}

/** Cada recepción se guarda, también duplicados y rechazos. */
export interface ReceiptRecord {
  readonly sequence: number;
  readonly receivedAt: Instant;
  readonly turnClock: Minute;
  readonly event: ClinicalEvent;
  /** Resultado al recibirlo. El vigente sale de la proyección. */
  readonly receipt: EventReceipt;
}

/** Lo que una persona decidió y no es un hecho clínico. */
export type Order = Annulment | Clarification | Stay | Extension;

export interface Annulment {
  readonly type: 'annulment';
  readonly patientId: string;
  readonly eventId: string;
  /** Null si se corrigió: el evento correcto es `replacedBy`. */
  readonly reason: AnnulmentReason | null;
  readonly replacedBy: string | null;
}

/** Alguien revisó un caso que el servicio no puede resolver solo. */
export interface Clarification {
  readonly type: 'clarification';
  readonly patientId: string;
  readonly eventIds: readonly string[];
}

/** Alguien dijo que la persona sigue en su box. */
export interface Stay {
  readonly type: 'stay';
  readonly patientId: string;
  readonly arrivalId: string;
}

/** El turno termina más tarde. */
export interface Extension {
  readonly type: 'extension';
  readonly to: Minute;
}

export interface OrderRecord<T extends Order = Order> {
  /** Comparte la numeración de las recepciones: dice qué se supo antes. */
  readonly sequence: number;
  readonly receivedAt: Instant;
  readonly turnClock: Minute;
  readonly order: T;
}

export interface LogRecord {
  readonly sequence: number;
  readonly type: LogType;
  readonly at: Minute;
  readonly turnClock: Minute;
  readonly recordedAt: Instant;
  readonly patientId: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly detail: string;
  /** Clave del hecho del dominio, o null si no viene de la proyección. */
  readonly factKey: string | null;
  readonly corrects: number | null;
}

export interface AssignmentRecord {
  readonly key: string;
  readonly patientId: string;
  /** Llegada vigente al pedir box. `Engine.episodeOf` dice a qué episodio corresponde hoy. */
  readonly arrivalId: string;
  readonly state: AssignmentState;
  readonly rounds: number;
  readonly requestedAt: Minute;
  readonly requestedInstant: Instant;
  readonly confirmedInstant: Instant | null;
  readonly lastSentInstant: Instant | null;
}

export interface AttemptRecord {
  readonly key: string;
  readonly round: number;
  readonly attempt: 1 | 2 | 3;
  readonly startedAt: Instant;
  /** Null mientras está en vuelo. */
  readonly result: AttemptResult | null;
  readonly elapsedMs: number | null;
}

/**
 * Diario de entradas y registros. Todo es síncrono.
 * La bitácora y las recepciones son de solo agregar: la base rechaza modificarlas.
 */
export interface Store {
  /** Si `work` lanza, no queda nada guardado. No se anida. */
  transaction<T>(work: () => T): T;

  insertTurn(turn: TurnRecord): void;
  updateTurn(turn: TurnRecord): void;
  /** Borra el turno y todo lo suyo. Es la única forma de borrar. */
  deleteTurn(turnId: string): void;
  turns(): TurnRecord[];

  appendReceipt(turnId: string, receipt: Omit<ReceiptRecord, 'sequence'>): ReceiptRecord;
  /** En orden de recepción. */
  receipts(turnId: string): ReceiptRecord[];
  appendOrder(turnId: string, order: Omit<OrderRecord, 'sequence'>): OrderRecord;
  orders(turnId: string): OrderRecord[];

  appendLog(turnId: string, entries: ReadonlyArray<Omit<LogRecord, 'sequence'>>): LogRecord[];
  log(turnId: string, after: number, limit: number): LogRecord[];
  /** Las anteriores a `before`, de la más nueva a la más antigua. */
  newestLog(turnId: string, before: number, limit: number): LogRecord[];
  patientLog(turnId: string, patientId: string): LogRecord[];
  /** Hechos registrados que ninguna corrección ha dejado sin efecto: clave -> secuencia. */
  activeFacts(turnId: string): Map<string, number>;

  /** Crea o reemplaza el estado actual; el historial queda en la bitácora. */
  saveAssignment(turnId: string, assignment: AssignmentRecord): void;
  assignments(turnId: string): AssignmentRecord[];
  /** Crea el intento, o lo completa si estaba en vuelo. Un intento completo no cambia. */
  saveAttempt(turnId: string, attempt: AttemptRecord): void;
  attempts(turnId: string): AttemptRecord[];

  close(): void;
}
