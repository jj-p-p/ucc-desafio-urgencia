import type { EventReceipt, Instant } from '../contract.ts';
import type { ClinicalEvent, Minute } from '../domain/types.ts';
import type {
  AssignmentRecord,
  AttemptRecord,
  LogRecord,
  Order,
  Store,
  TurnRecord,
} from './ports.ts';
import { isNotice, type TurnState } from './turn-state.ts';

/** Lo que hay que decir de una entrada; el resto lo completa el borrador. */
export type NewEntry = Pick<LogRecord, 'type' | 'detail'> &
  Partial<Omit<LogRecord, 'sequence' | 'turnClock' | 'recordedAt'>>;

export interface DraftOptions {
  readonly store: Store;
  readonly state: TurnState;
  /** Jornada de ejemplo del turno, o vacía. */
  readonly script: readonly ClinicalEvent[];
  readonly now: Instant;
  /** Milisegundos del proceso, para el ritmo de la reproducción. */
  readonly processNow: number;
}

/**
 * Cambio en curso. Escribe en la transacción abierta y arma aparte el estado siguiente: si algo
 * falla, la base deshace lo escrito y el estado anterior sigue intacto.
 */
export class TurnDraft {
  readonly script: readonly ClinicalEvent[];
  readonly now: Instant;
  readonly processNow: number;
  readonly #store: Store;
  readonly #savedTurn: TurnRecord;
  #state: TurnState;

  constructor({ store, state, script, now, processNow }: DraftOptions) {
    this.#store = store;
    this.#state = state;
    this.#savedTurn = state.turn;
    this.script = script;
    this.now = now;
    this.processNow = processNow;
  }

  get state(): TurnState {
    return this.#state;
  }

  get clock(): Minute {
    return this.#state.turn.clock;
  }

  update(changes: Partial<TurnState>): void {
    this.#state = { ...this.#state, ...changes };
  }

  updateTurn(changes: Partial<TurnRecord>): void {
    this.update({ turn: { ...this.#state.turn, ...changes } });
  }

  addReceipt(event: ClinicalEvent, receipt: EventReceipt): void {
    const record = this.#store.appendReceipt(this.#state.turn.id, {
      receivedAt: this.now,
      turnClock: this.clock,
      event,
      receipt,
    });
    this.update({ receipts: [...this.#state.receipts, record] });
  }

  addOrder(order: Order): void {
    const record = this.#store.appendOrder(this.#state.turn.id, {
      receivedAt: this.now,
      turnClock: this.clock,
      order,
    });
    this.update({ orders: [...this.#state.orders, record] });
  }

  /** Devuelve la secuencia de la entrada. */
  log(entry: NewEntry): number {
    const [record] = this.#store.appendLog(this.#state.turn.id, [
      {
        at: this.clock,
        patientId: null,
        from: null,
        to: null,
        factKey: null,
        corrects: null,
        ...entry,
        turnClock: this.clock,
        recordedAt: this.now,
      },
    ]);
    if (!record) throw new Error('El diario no devolvió la entrada agregada.');
    if (isNotice(record)) this.update({ notices: [...this.#state.notices, record] });
    return record.sequence;
  }

  entry(sequence: number): LogRecord {
    const [record] = this.#store.log(this.#state.turn.id, sequence - 1, 1);
    if (!record) throw new Error('La entrada de la bitácora no existe.');
    return record;
  }

  saveAssignment(record: AssignmentRecord): void {
    this.#store.saveAssignment(this.#state.turn.id, record);
    this.update({ assignments: new Map(this.#state.assignments).set(record.key, record) });
  }

  saveAttempt(record: AttemptRecord): void {
    this.#store.saveAttempt(this.#state.turn.id, record);
    const known = this.#state.attempts.get(record.key) ?? [];
    const last = known.at(-1);
    const isSame = last?.round === record.round && last.attempt === record.attempt;
    const attempts = [...(isSame ? known.slice(0, -1) : known), record];
    this.update({ attempts: new Map(this.#state.attempts).set(record.key, attempts) });
  }

  /** Una sola vez por cambio, al final: así el reloj queda guardado junto con lo que registró. */
  saveTurn(): void {
    if (this.#state.turn !== this.#savedTurn) this.#store.updateTurn(this.#state.turn);
  }
}
