import { mkdtempSync, rmSync } from 'node:fs';
import { type ClientRequest, type IncomingHttpHeaders, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished } from 'vitest';
import type { Application, BoardListener, OrderResult } from '../../src/application/ports.ts';
import type {
  BatchReceipt,
  Board,
  HandoverResponse,
  LogResponse,
  MetricsResponse,
} from '../../src/contract.ts';
import { type HttpOptions, type RunningHttp, startHttp } from '../../src/http/server.ts';
import { FakeTimers } from '../support/fake-timers.ts';
import { assignment, board, metrics, patient, receipt } from '../web/sample.ts';

export const TURN = 'turno-secreto';

/** Aplicación que responde siempre bien, anota cómo la llamaron y deja publicar tableros. */
export class FakeApplication implements Application {
  readonly calls: Array<[method: string, ...args: unknown[]]> = [];
  readonly listeners = new Set<BoardListener>();
  current: Board = board();

  readonly batch: BatchReceipt = {
    recibidos: 1,
    aceptados: 1,
    duplicados: 0,
    rechazados: 0,
    invalidos: [],
    resultados: [receipt()],
    sin_procesar: null,
  };
  readonly page: LogResponse = { entradas: [], siguiente: null };
  readonly report: MetricsResponse = metrics();
  readonly summary: HandoverResponse = {
    desde: '2026-12-16T08:00',
    hora: '2026-12-16T11:00',
    cola: { antes: 2, ahora: 3 },
    excedidos: { antes: 0, ahora: 1 },
    llegadas: 4,
    triages: 3,
    pasos_a_box: 2,
    salidas: 1,
    salidas_por_confirmar: { total: 2, atrasadas: 1 },
    anulaciones: 0,
    llegadas_anuladas: [],
    correcciones: { total: 0, bajaron: 0 },
    camas_sin_respuesta: [],
  };
  order: OrderResult = { isNew: true, response: { episodio: null, evento_anulable: 'tablero-1' } };

  #record<T>(result: T, method: string, ...args: unknown[]): T {
    this.calls.push([method, ...args]);
    return result;
  }

  createTurn(body: unknown) {
    return this.#record(this.current, 'createTurn', body);
  }
  removeTurn(turnId: string) {
    this.#record(undefined, 'removeTurn', turnId);
  }
  board(turnId: string) {
    return this.#record(this.current, 'board', turnId);
  }
  queue(turnId: string, cutoff?: string) {
    return this.#record({ corte: '2026-12-16T11:05', cola: [] }, 'queue', turnId, cutoff);
  }
  receive(turnId: string, event: unknown) {
    return this.#record(receipt(), 'receive', turnId, event);
  }
  async receiveBatch(turnId: string, lines: string) {
    return this.#record(this.batch, 'receiveBatch', turnId, lines);
  }
  patient(turnId: string, patientId: string) {
    return this.#record(patient(), 'patient', turnId, patientId);
  }
  registerArrival(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'registerArrival', turnId, patientId, order);
  }
  registerTriage(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'registerTriage', turnId, patientId, order);
  }
  startCare(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'startCare', turnId, patientId, order);
  }
  endCare(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'endCare', turnId, patientId, order);
  }
  annul(turnId: string, eventId: string, order: unknown) {
    return this.#record(this.order, 'annul', turnId, eventId, order);
  }
  clarify(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'clarify', turnId, patientId, order);
  }
  confirmStay(turnId: string, patientId: string, order: unknown) {
    return this.#record(this.order, 'confirmStay', turnId, patientId, order);
  }
  requestBox(turnId: string, patientId: string) {
    return this.#record(assignment(), 'requestBox', turnId, patientId);
  }
  confirmRelease(turnId: string, key: string) {
    return this.#record(assignment({ estado: 'cerrada' }), 'confirmRelease', turnId, key);
  }
  log(turnId: string, after: number, limit: number) {
    return this.#record(this.page, 'log', turnId, after, limit);
  }
  newestLog(turnId: string, before: number | null, limit: number) {
    return this.#record(this.page, 'newestLog', turnId, before, limit);
  }
  metrics(turnId: string) {
    return this.#record(this.report, 'metrics', turnId);
  }
  handover(turnId: string, since?: string) {
    return this.#record(this.summary, 'handover', turnId, since);
  }
  controlClock(turnId: string, command: unknown) {
    return this.#record(this.current, 'controlClock', turnId, command);
  }
  extend(turnId: string, order: unknown) {
    const result = { isNew: this.order.isNew, board: this.current };
    return this.#record(result, 'extend', turnId, order);
  }
  controlSimulator(turnId: string, command: unknown) {
    return this.#record(this.current.simulador, 'controlSimulator', turnId, command);
  }
  subscribe(turnId: string, listener: BoardListener) {
    this.#record(undefined, 'subscribe', turnId);
    this.listeners.add(listener);
    listener.board(this.current);
    return () => {
      this.listeners.delete(listener);
    };
  }
  activeTurns() {
    return 3;
  }
  async close() {}

  publish(next: Board): void {
    this.current = next;
    for (const listener of this.listeners) listener.board(next);
  }
  end(): void {
    for (const listener of this.listeners) listener.ended();
  }
}

export interface TestHttp extends RunningHttp {
  readonly application: FakeApplication;
  readonly timers: FakeTimers;
  /** Lo que se escribió en el registro del servicio. */
  readonly logged: unknown[][];
}

/** Servidor real en un puerto libre que se cierra al terminar la prueba. */
export async function runHttp(options: Partial<HttpOptions> = {}): Promise<TestHttp> {
  const application = new FakeApplication();
  const timers = new FakeTimers();
  const logged: unknown[][] = [];
  const http = await startHttp({
    application,
    timers,
    log: (...entry) => logged.push(entry),
    files: new Map(),
    host: '127.0.0.1',
    port: 0,
    trustProxy: false,
    ...options,
  });
  onTestFinished(async () => {
    const closed = http.close();
    // Corta lo que una prueba fallida haya dejado a medias.
    await timers.advance(5_000);
    await closed;
  });
  return { ...http, application, timers, logged };
}

export function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'http-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Espera un efecto de la red sin fijar un plazo: si nunca ocurre, vence la prueba. */
export async function until(condition: () => boolean): Promise<void> {
  let finished = false;
  // Si la prueba vence, este ciclo no debe seguir ocupando el proceso.
  onTestFinished(() => {
    finished = true;
  });
  while (!finished && !condition()) await new Promise((resolve) => setImmediate(resolve));
}

export interface HttpReply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly bytes: Buffer;
  /** El cuerpo como JSON, o null si viene vacío. */
  readonly json: unknown;
}

/** Con `node:http` y no `fetch`, que corrige la dirección antes de enviarla. */
export function open(
  url: string,
  method: string,
  path: string,
  headers: Record<string, string> = {},
): ClientRequest {
  const { hostname, port } = new URL(url);
  const outgoing = request({ hostname, port, method, path, headers, agent: false });
  onTestFinished(() => void outgoing.destroy());
  return outgoing;
}

export function finish(outgoing: ClientRequest, body?: string | Buffer): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    outgoing.on('error', reject);
    outgoing.on('response', (reply) => {
      const chunks: Buffer[] = [];
      reply.on('data', (chunk: Buffer) => chunks.push(chunk));
      reply.on('error', reject);
      reply.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const isJson = bytes.length > 0 && reply.headers['content-type']?.includes('json');
        resolve({
          status: reply.statusCode ?? 0,
          headers: reply.headers,
          bytes,
          json: isJson ? JSON.parse(bytes.toString('utf8')) : null,
        });
      });
    });
    outgoing.end(body);
  });
}

export function get(url: string, path: string, headers?: Record<string, string>) {
  return finish(open(url, 'GET', path, headers));
}

export function sendJson(
  url: string,
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const outgoing = open(url, method, path, { 'content-type': 'application/json', ...headers });
  return finish(outgoing, JSON.stringify(body));
}

/** Cuerpo exacto de un error sin detalles, con un mensaje que contiene `text`. */
export function errorOf(code: string, text = ' ') {
  return { error: { codigo: code, mensaje: expect.stringContaining(text) } };
}
