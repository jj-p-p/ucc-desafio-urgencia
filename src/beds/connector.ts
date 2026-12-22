import {
  type AttemptNumber,
  type AttemptOutcome,
  BED_POLICY,
  type BedConnector,
  type BedConnectorOptions,
  type LookupOutcome,
  type TransportReply,
} from './types.ts';

/** Lo mismo que se acepta en el box de un evento: otro texto nunca podría compararse con él. */
const BOX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,64}$/;

type CallResult =
  | { readonly kind: 'reply'; readonly reply: TransportReply }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'network' }
  | { readonly kind: 'cancelled' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isBox(value: unknown): value is string {
  return typeof value === 'string' && BOX.test(value);
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function readAssignment({ status, body }: TransportReply, patientId: string): AttemptOutcome {
  if (isSuccess(status)) {
    return isRecord(body) && body.paciente_id === patientId && isBox(body.box)
      ? { kind: 'assigned', box: body.box }
      : { kind: 'invalid_response' };
  }
  if (status === 408 || status === 429 || status >= 500) return { kind: 'unavailable', status };
  return { kind: 'refused', status };
}

/**
 * Decir «no hay box» cierra el caso, así que ante cualquier duda se responde `unavailable`: un
 * elemento ilegible de la lista podría ser justamente el de esta clave.
 */
function readLookup({ status, body }: TransportReply, key: string): LookupOutcome {
  const list = isSuccess(status) && isRecord(body) ? body.asignaciones : null;
  if (!Array.isArray(list)) return { kind: 'unavailable' };
  const match = list.find((item) => isRecord(item) && item.clave === key);
  if (match) return isBox(match.box) ? { kind: 'found', box: match.box } : { kind: 'unavailable' };
  const readable = list.every((item) => isRecord(item) && typeof item.clave === 'string');
  return readable ? { kind: 'found', box: null } : { kind: 'unavailable' };
}

export function createBedConnector(options: BedConnectorOptions): BedConnector {
  const { transport, timers, random, timeScale } = options;

  /** Termina con lo primero que ocurra, aunque el transporte tarde en obedecer el aborto. */
  function call(
    start: (signal: AbortSignal) => Promise<TransportReply>,
    signal: AbortSignal,
  ): Promise<CallResult> {
    return new Promise((resolve) => {
      const request = new AbortController();
      const finish = (result: CallResult) => {
        cancelTimeout();
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const cut = (kind: 'timeout' | 'cancelled') => {
        request.abort();
        finish({ kind });
      };
      const onAbort = () => cut('cancelled');
      const cancelTimeout = timers.after(BED_POLICY.attemptTimeoutMs * timeScale, () =>
        cut('timeout'),
      );
      signal.addEventListener('abort', onAbort);
      start(request.signal).then(
        (reply) => finish({ kind: 'reply', reply }),
        () => finish({ kind: 'network' }),
      );
    });
  }

  /** Al abortar termina antes; quien llama vuelve a mirar la señal. */
  function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        cancel();
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const cancel = timers.after(ms, finish);
      signal.addEventListener('abort', finish);
    });
  }

  return {
    async requestBox(request, observer, signal) {
      for (let number = 1; number <= BED_POLICY.attemptsPerRound; number++) {
        const attempt = number as AttemptNumber;
        const delay = BED_POLICY.retryDelaysMs[number - 2];
        if (delay !== undefined && !signal.aborted) {
          await pause(delay * (1 + random() / 2) * timeScale, signal);
        }
        if (signal.aborted) return { kind: 'cancelled' };

        observer.attemptStarted(attempt);
        // Quien observa pudo cancelar la ronda al enterarse.
        if (signal.aborted) return { kind: 'cancelled' };
        const startedAt = timers.now();
        const result = await call((cut) => transport.assign(request, cut), signal);
        // Cancelada, la ronda ya no le pertenece a quien la pidió: no se le avisa nada más.
        if (result.kind === 'cancelled' || signal.aborted) return { kind: 'cancelled' };

        const outcome =
          result.kind === 'reply' ? readAssignment(result.reply, request.patientId) : result;
        observer.attemptFinished(attempt, outcome, Math.round(timers.now() - startedAt));
        if (outcome.kind === 'assigned') return { ...outcome, attempts: attempt };
        if (outcome.kind === 'refused') return { ...outcome, attempts: attempt };
      }
      return { kind: 'exhausted' };
    },

    async lookup(key, signal) {
      if (signal.aborted) return { kind: 'unavailable' };
      const result = await call((cut) => transport.list(cut), signal);
      return result.kind === 'reply' ? readLookup(result.reply, key) : { kind: 'unavailable' };
    },
  };
}
