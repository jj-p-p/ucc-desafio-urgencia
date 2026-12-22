import type {
  AssignmentRecord,
  AttemptRecord,
  LogRecord,
  OrderRecord,
  ReceiptRecord,
  Store,
  TurnRecord,
} from '../../src/application/ports.ts';

/** Registros válidos; cada prueba cambia solo lo que le importa. */

export function turn(changes: Partial<TurnRecord> = {}): TurnRecord {
  return {
    id: 'turno-a',
    source: 'oficial',
    createdAt: '2026-12-22T14:00:00.000Z',
    lastUsedAt: '2026-12-22T14:00:00.000Z',
    startsAt: 29_940_840,
    clock: 29_940_845,
    speed: 5,
    realTime: null,
    scriptPosition: 3,
    seed: 42,
    bedSystemDown: false,
    ...changes,
  };
}

export function receipt(eventId: string): Omit<ReceiptRecord, 'sequence'> {
  return {
    receivedAt: '2026-12-22T14:03:11.250Z',
    turnClock: 29_940_845,
    event: { id: eventId, patientId: 'PAC-1', at: 29_940_841, kind: 'triage', category: 3 },
    receipt: {
      event_id: eventId,
      resultado: 'rechazado',
      atrasado: true,
      conflicto: false,
      codigo_rechazo: 'sin_llegada',
      motivo: 'No hay una llegada registrada',
      reconsiderados: ['EV-7'],
      invalidados: [],
    },
  };
}

export function logEntry(
  changes: Partial<Omit<LogRecord, 'sequence'>> = {},
): Omit<LogRecord, 'sequence'> {
  return {
    type: 'cambio_de_estado',
    at: 29_940_841,
    turnClock: 29_940_845,
    recordedAt: '2026-12-22T14:03:11.250Z',
    patientId: 'PAC-1',
    from: null,
    to: 'esperando_triage',
    detail: 'Llegó a la urgencia',
    factKey: null,
    corrects: null,
    ...changes,
  };
}

export function order(changes: Partial<Omit<OrderRecord, 'sequence'>> = {}) {
  return {
    receivedAt: '2026-12-22T14:03:11.250Z',
    turnClock: 29_940_845,
    order: {
      type: 'annulment',
      patientId: 'PAC-1',
      eventId: 'EV-1',
      reason: 'no_entro',
      replacedBy: null,
    },
    ...changes,
  } satisfies Omit<OrderRecord, 'sequence'>;
}

export function assignment(changes: Partial<AssignmentRecord> = {}): AssignmentRecord {
  return {
    key: '2026-12-16:PAC-1:EV-1',
    patientId: 'PAC-1',
    arrivalId: 'EV-1',
    state: { status: 'requesting', attempt: 1, pendingSince: null },
    rounds: 1,
    requestedAt: 29_940_845,
    requestedInstant: '2026-12-22T14:03:11.250Z',
    confirmedInstant: null,
    lastSentInstant: null,
    ...changes,
  };
}

export function attempt(changes: Partial<AttemptRecord> = {}): AttemptRecord {
  return {
    key: '2026-12-16:PAC-1:EV-1',
    round: 1,
    attempt: 1,
    startedAt: '2026-12-22T14:03:11.260Z',
    result: null,
    elapsedMs: null,
    ...changes,
  };
}

/** Guarda un turno con un registro de cada tipo. */
export function fillTurn(store: Store, id: string): void {
  store.insertTurn(turn({ id }));
  store.appendReceipt(id, receipt('EV-1'));
  store.appendOrder(id, order());
  store.appendLog(id, [
    logEntry({ factKey: 'transition:EV-1' }),
    logEntry({ type: 'correccion', corrects: 1 }),
  ]);
  store.saveAssignment(id, assignment());
  store.saveAttempt(id, attempt());
}

/** Todo lo que el puerto deja leer de un turno. */
export function contents(store: Store, id: string) {
  return {
    turn: store.turns().find((stored) => stored.id === id),
    receipts: store.receipts(id),
    orders: store.orders(id),
    log: store.log(id, 0, 1_000),
    facts: store.activeFacts(id),
    assignments: store.assignments(id),
    attempts: store.attempts(id),
  };
}
