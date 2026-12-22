import { createBedConnector } from '../../src/beds/connector.ts';
import type {
  AttemptOutcome,
  BedConnectorOptions,
  BedRequest,
  BedTransport,
  RoundObserver,
  TransportReply,
} from '../../src/beds/types.ts';
import { FakeTimers } from '../support/fake-timers.ts';

export const REQUEST: BedRequest = { patientId: 'PAC-204', key: '2026-12-16:PAC-204:EV-0004' };

/** Qué responde una llamada y a los cuántos milisegundos. `never` ignora incluso el aborto. */
export type Step =
  | { readonly after?: number; readonly status: number; readonly body?: unknown }
  | { readonly after?: number; readonly error: Error }
  | 'never';

export const assigned = (box = 'BOX-3', after = 0): Step => ({
  after,
  status: 200,
  body: { paciente_id: REQUEST.patientId, box },
});

export interface Call {
  readonly at: number;
  readonly request: BedRequest | null;
  readonly signal: AbortSignal;
}

/** Transporte con guion. No obedece el aborto: así se ve qué hace el conector por su cuenta. */
export function scriptedTransport(timers: FakeTimers, steps: readonly Step[]) {
  const calls: Call[] = [];
  function answer(request: BedRequest | null, signal: AbortSignal): Promise<TransportReply> {
    const step = steps[calls.length];
    calls.push({ at: timers.now(), request, signal });
    return new Promise((resolve, reject) => {
      if (!step) throw new Error('Llamada de más.');
      if (step === 'never') return;
      timers.after(step.after ?? 0, () => {
        if ('error' in step) reject(step.error);
        else resolve({ status: step.status, body: step.body ?? null });
      });
    });
  }
  const transport: BedTransport = {
    assign: answer,
    list: (signal) => answer(null, signal),
  };
  return { transport, calls };
}

export type Note =
  | { readonly started: number; readonly at: number }
  | { readonly finished: number; readonly outcome: AttemptOutcome; readonly elapsedMs: number };

export function recordingObserver(timers: FakeTimers) {
  const notes: Note[] = [];
  const observer: RoundObserver = {
    attemptStarted: (attempt) => notes.push({ started: attempt, at: timers.now() }),
    attemptFinished: (attempt, outcome, elapsedMs) =>
      notes.push({ finished: attempt, outcome, elapsedMs }),
  };
  return { observer, notes };
}

export function scenario(steps: readonly Step[], options: Partial<BedConnectorOptions> = {}) {
  const timers = new FakeTimers();
  const { transport, calls } = scriptedTransport(timers, steps);
  const connector = createBedConnector({
    transport,
    timers,
    random: () => 0,
    timeScale: 1,
    ...options,
  });
  const { observer, notes } = recordingObserver(timers);
  const abort = new AbortController();
  return {
    timers,
    connector,
    calls,
    observer,
    notes,
    abort,
    request: () => connector.requestBox(REQUEST, observer, abort.signal),
    lookup: () => connector.lookup(REQUEST.key, abort.signal),
  };
}
