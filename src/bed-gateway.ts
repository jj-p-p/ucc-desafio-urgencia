import type { ApplicationDependencies, BedGateway } from './application/ports.ts';
import type { BedSystemControl } from './bed-system-control.ts';
import { createBedConnector } from './beds/connector.ts';
import { createHttpTransport } from './beds/http-transport.ts';
import type { BedConnector, BedConnectorOptions, BedTransport } from './beds/types.ts';
import type { PatientMovements } from './patient-movements.ts';

export type BedGatewayOptions = Omit<BedConnectorOptions, 'transport'> & {
  /** Dónde está el sistema de camas. Es otro proceso: puede no estar, o volver sin memoria. */
  readonly url: string;
  readonly control: BedSystemControl;
  readonly movements: Pick<PatientMovements, 'after' | 'onChange'>;
  readonly log: ApplicationDependencies['log'];
};

/** Por envío: el sistema de camas rechaza un cuerpo muy grande. */
const MOVEMENTS_PER_ORDER = 50;

export interface RunningBedGateway extends BedGateway {
  /** Termina de enviar lo pendiente, o lo deja si no responde. Al volver a partir se retoma. */
  settle(): Promise<void>;
}

/** Cada turno tiene su espacio en el sistema de camas, con el mismo identificador, y su conector. */
export function createBedGateway({
  url,
  control,
  movements,
  log,
  ...options
}: BedGatewayOptions): RunningBedGateway {
  const turns = new Map<string, { connector: BedConnector; line: Line; closed: AbortController }>();
  /** Espacios por eliminar. Si no responde, se intenta otra vez cuando vuelva. */
  const removals = new Map<string, Promise<void>>();
  let isUnreachable = false;

  /** Un solo aviso por corte: con cada cambio del turno se vuelve a intentar. */
  function report(error: unknown): void {
    if (!isUnreachable) log('El sistema de camas no está disponible.', { error: String(error) });
    isUnreachable = true;
  }

  function remove(turnId: string): Promise<void> {
    const removal = control.removeSpace(turnId).then(
      () => void removals.delete(turnId),
      (error: unknown) => {
        report(error);
        throw error;
      },
    );
    removal.catch(() => {});
    removals.set(turnId, removal);
    return removal;
  }

  /** Mantiene al sistema de camas al tanto de un turno. */
  function openLine(turnId: string, seed: number): Line {
    let isDown = false;
    /** Si el espacio existe con lo último indicado. Deja de saberse con cualquier falla. */
    let isOpen = false;
    let isBehind = true;
    let heard = 0;
    let running: Promise<void> | null = null;

    async function catchUp(): Promise<void> {
      if (removals.has(turnId)) await removals.get(turnId)?.catch(() => remove(turnId));
      while (!isOpen || isBehind) {
        if (!isOpen) {
          isOpen = true;
          isBehind = true;
          heard = await control.openSpace(turnId, { seed, isDown });
          continue;
        }
        isBehind = false;
        // Caído no recibe nada: lo que ocurra lo recibe al volver.
        if (isDown) return;
        const { movements: pending, readTo } = movements.after(turnId, heard);
        for (let from = 0; from < pending.length; from += MOVEMENTS_PER_ORDER) {
          await control.hear(turnId, pending.slice(from, from + MOVEMENTS_PER_ORDER));
        }
        heard = readTo;
      }
    }

    function ready(): Promise<void> {
      running ??= catchUp()
        .then(
          () => {
            isUnreachable = false;
          },
          (error: unknown) => {
            isOpen = false;
            throw error;
          },
        )
        .finally(() => {
          running = null;
        });
      return running;
    }

    return {
      ready,
      changed() {
        isBehind = true;
        ready().catch(report);
      },
      setDown(down) {
        isDown = down;
        isOpen = false;
        ready().catch(report);
      },
      lost() {
        isOpen = false;
      },
    };
  }

  movements.onChange((turnId) => turns.get(turnId)?.line.changed());

  return {
    timeScale: options.timeScale,
    open(turnId, seed) {
      const existing = turns.get(turnId);
      if (existing) return existing.connector;

      const line = openLine(turnId, seed);
      const closed = new AbortController();
      const transport = createHttpTransport(`${url}/espacios/${encodeURIComponent(turnId)}`);
      const { requestBox, lookup } = createBedConnector({
        ...options,
        transport: throughLine(transport, line),
      });
      // Cerrar el turno corta también lo que esté en curso.
      const until = (signal: AbortSignal) => AbortSignal.any([signal, closed.signal]);
      const connector: BedConnector = {
        requestBox: (request, observer, signal) => requestBox(request, observer, until(signal)),
        lookup: (key, signal) => lookup(key, until(signal)),
      };
      turns.set(turnId, { connector, line, closed });
      line.changed();
      return connector;
    },
    close(turnId) {
      const turn = turns.get(turnId);
      if (!turn) return;
      turn.closed.abort();
      turns.delete(turnId);
      // Después de lo que se esté enviando, o el espacio volvería a crearse.
      removals.set(
        turnId,
        turn.line
          .ready()
          .catch(() => {})
          .then(() => remove(turnId)),
      );
      removals.get(turnId)?.catch(() => {});
    },
    setDown(turnId, down) {
      const turn = turns.get(turnId);
      if (!turn) throw new Error('El turno no está abierto.');
      turn.line.setDown(down);
    },
    async settle() {
      const lines = Array.from(turns.values(), ({ line }) => line.ready());
      await Promise.allSettled([...lines, ...removals.values()]);
    },
  };
}

interface Line {
  /** Termina cuando el sistema de camas sabe todo lo del turno; falla si no responde. */
  ready(): Promise<void>;
  changed(): void;
  setDown(down: boolean): void;
  /** Respondió que no conoce el turno: volvió sin memoria. */
  lost(): void;
}

/** Nadie pide un box antes de que camas sepa quién está en cada uno. */
function throughLine(transport: BedTransport, line: Line): BedTransport {
  async function send(signal: AbortSignal, order: () => ReturnType<BedTransport['list']>) {
    await orAborted(line.ready(), signal);
    const reply = await order();
    if (reply.status !== 404) return reply;
    line.lost();
    // Es una falla pasajera, no un rechazo: el próximo intento lo encuentra.
    throw new Error('El sistema de camas no conocía el turno.');
  }
  return {
    assign: (request, signal) => send(signal, () => transport.assign(request, signal)),
    list: (signal) => send(signal, () => transport.list(signal)),
  };
}

function orAborted(work: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
