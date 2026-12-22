import type { BoxView, QueueRow } from '../contract.ts';
import { sameBox } from '../domain/boxes.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { annulmentsIn, type TurnState } from './turn-state.ts';
import { clearedEvents, clearedKey } from './unresolved.ts';

/**
 * Pasos a un box que se anularon porque la persona era otra: alguien entró ahí y no figura. Se deduce
 * de las órdenes, sin guardar otro estado.
 */

type WrongStep = Extract<ClinicalEvent, { kind: 'care_start' }> & {
  /** De la anulación. */
  readonly sequence: number;
  readonly annulledAt: string;
};

/** Los que siguen sin respuesta, en el orden en que se anularon. */
export function openWrongSteps(state: TurnState): WrongStep[] {
  const { orders, projection } = state;
  const steps = annulmentsIn(orders).flatMap(({ order, sequence, receivedAt }): WrongStep[] => {
    if (order.reason !== 'persona_equivocada') return [];
    const event = projection.events.find(({ id }) => id === order.eventId);
    return event?.kind === 'care_start' ? [{ ...event, sequence, annulledAt: receivedAt }] : [];
  });
  if (steps.length === 0) return [];
  const starts = [...projection.episodes.values()]
    .flat()
    .flatMap(({ careStart }) => careStart ?? []);
  const cleared = clearedEvents(state);
  const isCleared = ({ patientId, id }: WrongStep) => cleared.has(clearedKey(patientId, id));
  return steps.filter(
    (step) =>
      !starts.some(({ at, box }) => at >= step.at && sameBox(box, step.box)) &&
      // Dos errores seguidos en un box son la misma duda: aclarar el último cierra los anteriores.
      !steps.some(
        (later) =>
          later.sequence >= step.sequence && sameBox(later.box, step.box) && isCleared(later),
      ),
  );
}

/**
 * El último de cada box, por su nombre en mayúsculas. Es del box: sigue aunque la persona que se
 * registró por error pida uno, pase a otro o salga.
 */
export function missingStepsByBox(state: TurnState): ReadonlyMap<string, MissingInBox> {
  return new Map(
    openWrongSteps(state).map(({ id, patientId, box, at }) => [
      box.toUpperCase(),
      { box, paso: { paciente_id: patientId, hora: parser.formatTime(at), evento: id } },
    ]),
  );
}

export interface MissingInBox {
  /** Como lo escribió quien registró el paso. */
  readonly box: string;
  readonly paso: NonNullable<BoxView['paso_por_registrar']>;
}

/**
 * De quien volvió a la cola, para no ofrecerla otra vez en ese box. Además de lo anterior, termina
 * si pide un box o camas le confirma uno después de anular.
 */
export function wrongStepsInQueue(
  state: TurnState,
): ReadonlyMap<string, NonNullable<QueueRow['paso_por_registrar']>> {
  const { projection, orders, assignments } = state;
  const open = openWrongSteps(state);
  if (open.length === 0) return new Map();
  const lastAnnulment = new Map(
    annulmentsIn(orders).map(({ order, sequence }) => [order.patientId, sequence]),
  );
  return new Map(
    open
      .filter(({ patientId, at, sequence, annulledAt }) => {
        const visit = engine.currentEpisode(projection, patientId);
        const hasNewBox = [...assignments.values()].some(
          (request) =>
            request.patientId === patientId &&
            (request.requestedInstant >= annulledAt ||
              (request.confirmedInstant ?? '') >= annulledAt),
        );
        return (
          visit !== null &&
          visit.arrivedAt <= at &&
          lastAnnulment.get(patientId) === sequence &&
          !hasNewBox
        );
      })
      .map(({ id, patientId, box, at }) => [
        patientId,
        { box, hora: parser.formatTime(at), evento: id },
      ]),
  );
}
