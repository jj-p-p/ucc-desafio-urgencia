import { onTestFinished } from 'vitest';
import { createApplication } from '../../src/application/application.ts';
import { ApplicationError } from '../../src/application/errors.ts';
import type { Application, BedGateway, BoxUse, Store } from '../../src/application/ports.ts';
import { createBedConnector } from '../../src/beds/connector.ts';
import type { BedConnector, BedTransport, TransportReply } from '../../src/beds/types.ts';
import type {
  AlertType,
  AlertView,
  AssignmentView,
  Board,
  CategoryNumber,
  ErrorCode,
  IncomingEvent,
} from '../../src/contract.ts';
import type { ClinicalEvent } from '../../src/domain/types.ts';
import { openStore } from '../../src/persistence/store.ts';
import { officialDay } from '../domain/helpers.ts';
import { FakeTimers } from '../support/fake-timers.ts';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
/**
 * 8 boxes que se reparten en rueda, estén o no ocupados. El simulador real mira lo que pasa en ellos,
 * pero otro sistema podría repetir un box y el tablero tiene que avisarlo.
 */
const BOX_COUNT = 8;
const STARTED_AT = Date.parse('2026-12-22T14:00:00.000Z');

// ---------------------------------------------------------------- Sistema de camas con guion

export interface BedCall {
  readonly turnId: string;
  /** Milisegundos del proceso. */
  readonly at: number;
  /** Null en `GET /estado`. */
  readonly key: string | null;
  readonly patientId: string | null;
}

/**
 * `ok` asigna y responde. `lost` asigna, pero la respuesta no llega. `silent` no hace nada.
 * `broken` corta la conexión. Un número es ese código HTTP, sin asignar. Un objeto es un cuerpo 200
 * tal cual.
 */
export type BedReply = 'ok' | 'lost' | 'silent' | 'broken' | number | { readonly body: unknown };

/** Cumple el contrato de un sistema de camas idempotente; `reply` decide la suerte de cada llamada. */
export class FakeBeds implements BedGateway {
  /** Vale para los turnos que se abran después de cambiarla. */
  timeScale = 1;
  readonly calls: BedCall[] = [];
  readonly opened: Array<{ turnId: string; seed: number }> = [];
  readonly closed: string[] = [];
  /** Lo último que contó cada turno. Aquí no cambia qué box se da. */
  readonly boxUse = new Map<string, BoxUse>();
  /** Sobrevive a un reinicio del servicio, como un sistema externo. */
  readonly boxes = new Map<string, string>();
  reply: (call: BedCall) => BedReply = () => 'ok';
  readonly #timers: FakeTimers;
  readonly #connectors = new Map<string, BedConnector>();
  readonly #down = new Map<string, boolean>();

  constructor(timers: FakeTimers) {
    this.#timers = timers;
  }

  open(turnId: string, seed: number): BedConnector {
    const known = this.#connectors.get(turnId);
    if (known) return known;
    this.opened.push({ turnId, seed });
    this.#down.set(turnId, false);
    const transport: BedTransport = {
      assign: ({ key, patientId }) => this.#answer({ turnId, key, patientId }),
      list: () => this.#answer({ turnId, key: null, patientId: null }),
    };
    const connector = createBedConnector({
      transport,
      timers: this.#timers,
      random: () => 0,
      timeScale: this.timeScale,
    });
    this.#connectors.set(turnId, connector);
    return connector;
  }

  close(turnId: string): void {
    this.closed.push(turnId);
    this.#connectors.delete(turnId);
  }

  setDown(turnId: string, down: boolean): void {
    if (!this.#connectors.has(turnId)) throw new Error('El turno no está abierto.');
    this.#down.set(turnId, down);
  }

  setBoxUse(turnId: string, use: BoxUse): void {
    this.boxUse.set(turnId, use);
  }

  isDown(turnId: string): boolean {
    return this.#down.get(turnId) ?? false;
  }

  /** Claves pedidas, en orden. */
  get keys(): string[] {
    return this.calls.flatMap(({ key }) => key ?? []);
  }

  get lookups(): number {
    return this.calls.filter(({ key }) => key === null).length;
  }

  #answer(request: Omit<BedCall, 'at'>): Promise<TransportReply> {
    const call = { ...request, at: this.#timers.now() };
    this.calls.push(call);
    const reply = this.isDown(call.turnId) ? 503 : this.reply(call);
    if (reply === 'silent') return new Promise(() => {});
    if (reply === 'broken') return Promise.reject(new Error('Conexión cortada.'));
    if (typeof reply === 'number') return Promise.resolve({ status: reply, body: null });
    if (typeof reply === 'object') return Promise.resolve({ status: 200, body: reply.body });
    const { key, patientId } = call;
    if (key === null) {
      const asignaciones = [...this.boxes].map(([clave, box]) => ({ clave, box }));
      return Promise.resolve({ status: 200, body: { asignaciones } });
    }
    const box = this.boxes.get(key) ?? `BOX-${(this.boxes.size % BOX_COUNT) + 1}`;
    this.boxes.set(key, box);
    if (reply === 'lost') return new Promise(() => {});
    return Promise.resolve({ status: 200, body: { paciente_id: patientId, box } });
  }
}

// ---------------------------------------------------------------- Servicio

export type LogLine = { message: string; data?: Record<string, string | number | boolean> };

export interface Service {
  readonly app: Application;
  readonly store: Store;
  readonly beds: FakeBeds;
  readonly timers: FakeTimers;
  readonly logs: LogLine[];
  /** Cambia la hora del equipo sin que pase el tiempo del proceso. */
  shiftWallClock(ms: number): void;
  /** Corta el proceso sin aviso y lo vuelve a abrir sobre lo guardado, `stoppedFor` ms después. */
  restart(stoppedFor?: number): Service;
}

interface ServiceOptions {
  readonly store?: Store;
  readonly timers?: FakeTimers;
  readonly officialEvents?: readonly ClinicalEvent[];
}

/** Aplicación con reloj manual. La hora del equipo avanza junto con los temporizadores. */
export function startService(options: ServiceOptions = {}): Service {
  const store = options.store ?? memoryStore();
  return boot(store, STARTED_AT, null, 1, options);
}

function boot(
  store: Store,
  startedAt: number,
  previousBeds: FakeBeds | null,
  bootNumber: number,
  options: ServiceOptions,
): Service {
  const timers = options.timers ?? new FakeTimers();
  const beds = new FakeBeds(timers);
  if (previousBeds) {
    for (const [key, box] of previousBeds.boxes) beds.boxes.set(key, box);
    beds.reply = previousBeds.reply;
  }
  const logs: LogLine[] = [];
  let shift = 0;
  const turnIds = numbered('turno');
  const eventIds = numbered(`orden-${bootNumber}`);
  const app = createApplication({
    store,
    timers,
    wallClock: () => new Date(startedAt + shift + timers.now()),
    bootId: `arranque-${bootNumber}`,
    newTurnId: () => `${turnIds()}-${bootNumber}`,
    newSeed: () => 42,
    newEventId: eventIds,
    officialEvents: options.officialEvents ?? officialDay(),
    beds,
    log: (message, data) => logs.push(data ? { message, data } : { message }),
  });
  return {
    app,
    store,
    beds,
    timers,
    logs,
    shiftWallClock(ms) {
      shift += ms;
    },
    // El proceso anterior queda congelado: sus temporizadores no vuelven a avanzar.
    restart: (stoppedFor = 0) =>
      boot(store, startedAt + shift + timers.now() + stoppedFor, beds, bootNumber + 1, options),
  };
}

function numbered(prefix: string): () => string {
  let count = 0;
  return () => {
    count += 1;
    return `${prefix}-${count}`;
  };
}

export function memoryStore(): Store {
  const store = openStore(':memory:');
  onTestFinished(() => store.close());
  return store;
}

/** Servicio con un turno vacío, a ritmo real desde las 06:00. */
export function emptyTurn(options: ServiceOptions = {}, start = '06:00') {
  const service = startService(options);
  const turnId = service.app.createTurn({ datos: 'vacio', inicio: time(start) }).turno.turno_id;
  return { ...service, turnId, ...shortcuts(service, turnId) };
}

/** Servicio con la jornada de ejemplo, en pausa a las 06:00. */
export function officialTurn(options: ServiceOptions = {}) {
  const service = startService(options);
  const turnId = service.app.createTurn({ datos: 'oficial' }).turno.turno_id;
  return { ...service, turnId, ...shortcuts(service, turnId) };
}

/** Servicio con un turno simulado, en pausa a las 10:00. */
export function simulatedTurn(
  decide: 'persona' | 'simulacion',
  { semilla = 1, ...options }: ServiceOptions & { readonly semilla?: number } = {},
) {
  const service = startService(options);
  const { turno } = service.app.createTurn({ datos: 'simulada', decide, semilla });
  const { turno_id: turnId } = turno;
  return { ...service, turnId, ...shortcuts(service, turnId) };
}

export function shortcuts({ app }: Pick<Service, 'app'>, turnId: string) {
  /** La marca que muestra el tablero para la visita actual de esa persona. */
  const visitOf = (patientId = 'P') =>
    app.patient(turnId, patientId).episodios.at(-1)?.visita ?? 'ninguna:0';
  return {
    visitOf,
    arrive: (patientId = 'P', order: object = {}) => app.registerArrival(turnId, patientId, order),
    classify: (categoria: CategoryNumber, order: object = {}, patientId = 'P') =>
      app.registerTriage(turnId, patientId, {
        visita: visitOf(patientId),
        categoria,
        ...order,
      }),
    worsen: (categoria: CategoryNumber, order: object = {}, patientId = 'P') =>
      app.registerTriage(turnId, patientId, {
        visita: visitOf(patientId),
        categoria,
        empeoro: true,
        ...order,
      }),
    passTo: (box: string, order: object = {}, patientId = 'P') =>
      app.startCare(turnId, patientId, { visita: visitOf(patientId), box, ...order }),
    clarify: (eventos: unknown, patientId = 'P') => app.clarify(turnId, patientId, { eventos }),
    stay: (patientId = 'P', visita = visitOf(patientId)) =>
      app.confirmStay(turnId, patientId, { visita }),
    undo: (eventId: string | null | undefined, motivo = 'persona_equivocada') =>
      app.annul(turnId, eventId ?? 'ninguno', { motivo }),
    leave: (tipo: 'alta' | 'hospitalizacion' = 'alta', order: object = {}, patientId = 'P') =>
      app.endCare(turnId, patientId, { visita: visitOf(patientId), tipo, ...order }),
    extend: (fin: unknown = app.board(turnId).reloj.fin) => app.extend(turnId, { fin }),
    board: () => app.board(turnId),
    send: (...events: IncomingEvent[]) => events.map((event) => app.receive(turnId, event)),
    advanceTo: (hour: string) => app.controlClock(turnId, { accion: 'avanzar', hasta: time(hour) }),
    log: () => fullLog(app, turnId),
    /** Boxes que dio el sistema de camas a alguien que pasó a otro. */
    unused: () => app.metrics(turnId).camas.boxes_sin_uso,
  };
}

export function fullLog(app: Application, turnId: string) {
  const entries = [];
  let next: number | null = 0;
  while (next !== null) {
    const page = app.log(turnId, next, 200);
    entries.push(...page.entradas);
    next = page.siguiente;
  }
  return entries;
}

// ---------------------------------------------------------------- Eventos y consultas

/** `07:30` es esa hora del 16 de diciembre; también acepta la fecha completa. */
export const time = (hour: string): string => (hour.includes('T') ? hour : `2026-12-16T${hour}`);

const event = (id: string, hour: string, patientId: string) => ({
  event_id: id,
  paciente_id: patientId,
  fecha_hora: time(hour),
});

export const arrival = (id: string, hour: string, patientId = 'P'): IncomingEvent => ({
  ...event(id, hour, patientId),
  tipo: 'llegada',
});

export const triage = (
  id: string,
  hour: string,
  categoria: CategoryNumber,
  patientId = 'P',
): IncomingEvent => ({ ...event(id, hour, patientId), tipo: 'triage', categoria });

export const careStart = (
  id: string,
  hour: string,
  patientId = 'P',
  box = 'BOX-9',
): IncomingEvent => ({ ...event(id, hour, patientId), tipo: 'inicio_atencion', box });

export const discharge = (id: string, hour: string, patientId = 'P'): IncomingEvent => ({
  ...event(id, hour, patientId),
  tipo: 'alta',
});

/** Llegada y triage en el mismo minuto: la persona queda en la cola. */
export const waiting = (
  patientId: string,
  hour: string,
  category: CategoryNumber = 3,
): IncomingEvent[] => [
  arrival(`${patientId}-llegada`, hour, patientId),
  triage(`${patientId}-triage`, hour, category, patientId),
];

export const keyFor = (patientId: string) => `2026-12-16:${patientId}:${patientId}-llegada`;

export const patients = (board: Board): string[] =>
  board.cola.map(({ paciente_id }) => paciente_id);

export function assignmentOf(board: Board, patientId = 'P'): AssignmentView | null | undefined {
  return board.cola.find(({ paciente_id }) => paciente_id === patientId)?.asignacion;
}

export const alerts = (board: Board, type: AlertType): AlertView[] =>
  board.alertas.filter(({ tipo }) => tipo === type);

/** Código de la falla que ve el cliente. Cualquier otro error se deja pasar. */
export function errorCode(work: () => unknown): ErrorCode | null {
  try {
    work();
  } catch (error) {
    if (error instanceof ApplicationError) return error.code;
    throw error;
  }
  return null;
}

/** Store que falla cuando se le pide, para ver qué queda después. */
export function faultyStore(store: Store = memoryStore()) {
  let failing: keyof Store | null = null;
  const proxy = new Proxy(store, {
    get(target, property: keyof Store) {
      return property === failing
        ? () => {
            throw new Error('Disco lleno.');
          }
        : target[property];
    },
  });
  return {
    store: proxy,
    fail(method: keyof Store | null) {
      failing = method;
    },
  };
}
