import type { LogRecord, Store } from './application/ports.ts';
import type { ClinicalEvent } from './domain/types.ts';
import type { Movement } from './simulator/types.ts';

/**
 * Los movimientos de pacientes de cada turno, como los tendría el sistema de admisión de un
 * hospital. La aplicación no participa: se leen de lo que ya quedó en el diario. Por eso un corte
 * o una caída no pierden nada, y siempre se puede seguir desde el último recibido.
 */
export interface PatientMovements {
  /** El mismo diario. Tras cada cambio guardado avisa de qué turnos son. */
  readonly store: Store;
  /** Los que hay después de esa secuencia, y hasta dónde se leyó. */
  after(turnId: string, sequence: number): { movements: Movement[]; readTo: number };
  /** Uno solo. Se llama después de guardar: lo que haga no deshace nada. */
  onChange(listener: (turnId: string) => void): void;
}

export function readPatientMovements(store: Store): PatientMovements {
  const changed = new Set<string>();
  let notify: (turnId: string) => void = () => {};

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
        for (const turnId of changed) notify(turnId);
        return result;
      },
    },
    after(turnId, sequence) {
      const entries = store.log(turnId, sequence, Number.MAX_SAFE_INTEGER);
      const events = () => store.receipts(turnId).map(({ event }) => event);
      return {
        movements: movementsIn(entries, events),
        readTo: entries.at(-1)?.sequence ?? sequence,
      };
    },
    onChange(listener) {
      notify = listener;
    },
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
