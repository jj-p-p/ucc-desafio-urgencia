import type { ApplicationDependencies, LogRecord, Store } from './application/ports.ts';
import type { ClinicalEvent } from './domain/types.ts';
import type { Movement, RunningSimulator } from './simulator/types.ts';

/**
 * Lleva al sistema de camas simulado los movimientos de cada turno, como haría el sistema de
 * admisión de un hospital. La aplicación no participa: esto lee lo que ya quedó en el diario. Por eso
 * un corte o una caída no pierden nada, y al volver se sigue desde el último recibido.
 */
export interface PatientMovements {
  /** El mismo diario. Tras cada cambio guardado reparte lo nuevo. */
  readonly store: Store;
  deliver(turnId: string): void;
  forget(turnId: string): void;
}

export function sharePatientMovements({
  store,
  simulator,
  log,
}: {
  readonly store: Store;
  readonly simulator: Pick<RunningSimulator, 'lastHeard' | 'hear'>;
  readonly log: ApplicationDependencies['log'];
}): PatientMovements {
  /** Hasta dónde se leyó cada bitácora: casi ninguna entrada es un movimiento. */
  const read = new Map<string, number>();
  const changed = new Set<string>();

  function send(turnId: string): void {
    const heard = simulator.lastHeard(turnId);
    if (heard === null) return;
    const after = Math.max(heard, read.get(turnId) ?? 0);
    const entries = store.log(turnId, after, Number.MAX_SAFE_INTEGER);
    const last = entries.at(-1);
    if (!last) return;
    const movements = movementsIn(entries, () => store.receipts(turnId).map(({ event }) => event));
    if (movements.length > 0) simulator.hear(turnId, movements);
    read.set(turnId, last.sequence);
  }

  /** Lo que ya se guardó vale aunque el sistema de camas falle: se repite con el próximo cambio. */
  function deliver(turnId: string): void {
    try {
      send(turnId);
    } catch (error) {
      log('El sistema de camas simulado no recibió los movimientos.', { error: String(error) });
    }
  }

  return {
    store: {
      ...store,
      appendLog(turnId, entries) {
        changed.add(turnId);
        return store.appendLog(turnId, entries);
      },
      transaction(work) {
        changed.clear();
        const result = store.transaction(work);
        for (const turnId of changed) deliver(turnId);
        return result;
      },
    },
    deliver,
    forget: (turnId) => void read.delete(turnId),
  };
}

const TRANSITION = 'transition:';
const EXITS: ReadonlySet<string | null> = new Set(['alta', 'hospitalizacion']);

/** `eventsOf` solo se usa si hay algún ingreso: el box no está en la bitácora, sino en el evento. */
function movementsIn(
  entries: readonly LogRecord[],
  eventsOf: () => readonly ClinicalEvent[],
): Movement[] {
  let events: readonly ClinicalEvent[] | undefined;
  const boxOf = (eventId: string) => {
    events ??= eventsOf();
    // El primero con ese código es el que vale: los demás son repetidos.
    const event = events.find(({ id }) => id === eventId);
    if (event?.kind !== 'care_start') throw new Error('El ingreso no corresponde a un evento.');
    return event.box;
  };
  return entries.flatMap((entry): Movement[] => {
    const { sequence, type, to, factKey, patientId, at } = entry;
    if (!factKey?.startsWith(TRANSITION) || patientId === null) return [];
    const id = factKey.slice(TRANSITION.length);
    if (type === 'correccion') return [{ sequence, id, kind: 'annulled' }];
    if (to === 'en_atencion') {
      return [{ sequence, id, kind: 'entered', patientId, box: boxOf(id), at }];
    }
    return EXITS.has(to) ? [{ sequence, id, kind: 'left', patientId, at }] : [];
  });
}
