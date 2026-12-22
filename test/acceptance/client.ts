import {
  API_PREFIX,
  type AssignmentView,
  type BatchReceipt,
  type Board,
  type ClockCommand,
  type CreateTurnRequest,
  type EventReceipt,
  type HealthResponse,
  type IncomingEvent,
  type LogEntryView,
  type LogResponse,
  type MetricsResponse,
  type PatientResponse,
  type QueueResponse,
  type SimulatorView,
} from '../../src/contract.ts';

export interface Reply<T> {
  readonly status: number;
  readonly body: T;
  readonly bytes: number;
}

export type Client = ReturnType<typeof createClient>;
export type Turn = ReturnType<Client['turn']>;

let clients = 0;

/**
 * Habla con el servicio solo por HTTP. Cada cliente se presenta con su propio origen: así los topes
 * por origen siguen activos sin que un cliente agote los de otro.
 */
export function createClient(url: string) {
  clients += 1;
  const origin = `10.0.${clients >> 8}.${clients & 255}`;

  async function call<T>(
    method: string,
    path: string,
    body?: string,
    contentType = 'application/json',
  ): Promise<Reply<T>> {
    const response = await fetch(url + API_PREFIX + path, {
      method,
      headers: {
        'x-forwarded-for': origin,
        ...(body !== undefined && { 'content-type': contentType }),
      },
      ...(body !== undefined && { body }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === '' ? null : JSON.parse(text)) as T,
      bytes: Buffer.byteLength(text),
    };
  }

  /** Como `call`, pero lanza si el código no es uno de los que promete el contrato. */
  async function expectStatus<T>(
    statuses: readonly number[],
    ...request: Parameters<typeof call>
  ): Promise<Reply<T>> {
    const reply = await call<T>(...request);
    if (!statuses.includes(reply.status)) {
      throw new Error(
        `${request[0]} ${request[1]} respondió ${reply.status}: ${JSON.stringify(reply.body)}`,
      );
    }
    return reply;
  }

  function turn(id: string) {
    const base = `/turnos/${id}`;
    const get = async <T>(path: string) => (await expectStatus<T>([200], 'GET', base + path)).body;
    const put = async <T>(path: string, body: unknown) =>
      (await expectStatus<T>([200], 'PUT', base + path, JSON.stringify(body))).body;

    return {
      id,
      board: () => get<Board>('/tablero'),
      queue: (cutoff?: string) => get<QueueResponse>(`/cola${cutoff ? `?corte=${cutoff}` : ''}`),
      send: (event: IncomingEvent) =>
        expectStatus<EventReceipt>(
          [201, 200, 409],
          'POST',
          `${base}/eventos`,
          JSON.stringify(event),
        ),
      sendBatch: async (lines: string) =>
        (
          await expectStatus<BatchReceipt>(
            [200],
            'POST',
            `${base}/eventos/lote`,
            lines,
            'application/x-ndjson',
          )
        ).body,
      patient: (patientId: string) => get<PatientResponse>(`/pacientes/${patientId}`),
      requestBox: async (patientId: string) =>
        (
          await expectStatus<AssignmentView>(
            [202],
            'POST',
            `${base}/pacientes/${patientId}/asignacion`,
          )
        ).body,
      metrics: () => get<MetricsResponse>('/metricas'),
      controlClock: (command: ClockCommand) => put<Board>('/reloj', command),
      setBedsDown: (caido: boolean) => put<SimulatorView>('/simulador', { caido }),
      remove: () => expectStatus<null>([204], 'DELETE', base),
      /** La bitácora completa, página por página. */
      async log(): Promise<LogEntryView[]> {
        const entries: LogEntryView[] = [];
        let after: number | null = 0;
        while (after !== null) {
          const page: LogResponse = await get(`/bitacora?desde=${after}&limite=200`);
          entries.push(...page.entradas);
          after = page.siguiente;
        }
        return entries;
      },
    };
  }

  return {
    origin,
    call,
    turn,
    health: async () => (await expectStatus<HealthResponse>([200], 'GET', '/salud')).body,
    async createTurn(request: CreateTurnRequest) {
      const { body } = await expectStatus<Board>([201], 'POST', '/turnos', JSON.stringify(request));
      return turn(body.turno.turno_id);
    },
  };
}
