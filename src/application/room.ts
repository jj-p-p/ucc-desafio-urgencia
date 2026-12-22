import type { RecordsView } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import type { Category, ClinicalEvent, Projection } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { LIMITS } from './limits.ts';
import { fullTurnText, noArrivalsText, noChangesText } from './room-texts.ts';
import type { TurnState } from './turn-state.ts';

/**
 * Lugar que queda en el turno. Siempre se guarda el que falta de la jornada de ejemplo y el que
 * puede necesitar cada persona hasta salir: quien ya entró no puede quedar a medias porque llegaron
 * otras.
 */

/** Veces que alguien puede empeorar desde esa categoría hasta C1. */
const worseningsFrom = (category: Category) => category - 1;
/** Triage, paso, salida y empeorar de C5 a C1. */
const KEPT_WHILE_UNTRIAGED = 3 + worseningsFrom(5);
/** Una persona nueva ocupa su llegada y todo lo anterior. */
const RECORDS_PER_PERSON = 1 + KEPT_WHILE_UNTRIAGED;
/** Para lo que nadie prevé: correcciones, anulaciones, repetidos y rechazados. */
const MARGIN = 100;
/** Con menos lugar libre que este se avisa: son varias horas de llegadas. */
const FEW_LEFT = 400;

interface Room {
  readonly events: number;
  readonly receipts: number;
  readonly kept: number;
}

type Script = readonly ClinicalEvent[];

function roomOf(state: TurnState, script: Script): Room {
  const { projection, receipts, orders, turn } = state;
  const pending = script.length - turn.scriptPosition;
  // Extender no gasta el lugar de nadie: tiene su propio máximo.
  const written = receipts.length + orders.filter(({ order }) => order.type !== 'extension').length;
  return {
    events: LIMITS.maxEventsPerTurn - projection.events.length - pending,
    receipts: LIMITS.maxReceiptsPerTurn - written - pending,
    kept: keptForPeople(projection),
  };
}

const leftIn = ({ events, receipts }: Room) => Math.min(events, receipts);

export function recordsView(state: TurnState, script: Script): RecordsView {
  const room = roomOf(state, script);
  const free = leftIn(room) - room.kept - MARGIN;
  const quedan = Math.max(0, Math.floor(free / RECORDS_PER_PERSON));
  if (leftIn(room) <= 0) return { estado: 'lleno', quedan };
  if (quedan === 0) return { estado: 'sin_llegadas', quedan };
  return { estado: free <= FEW_LEFT ? 'por_llenarse' : 'con_lugar', quedan };
}

/** Por qué no cabe ese evento, o null si cabe. */
export function refuseWithoutRoom({ state, script }: TurnDraft, event: ClinicalEvent) {
  const room = roomOf(state, script);
  const plentiful = room.kept + RECORDS_PER_PERSON + MARGIN;
  if (leftIn(room) >= plentiful) return null;
  const { projection, outcome } = engine.ingest(state.projection, event);
  if (outcome === 'duplicate') {
    // No agrega un evento, pero su recepción también se guarda.
    return room.receipts - 1 >= room.kept ? null : reasonFor(room, event);
  }
  const isNewcomer = event.kind === 'arrival' && keptForPeople(projection) > room.kept;
  return hasRoomAfter(room, projection, { events: 1, receipts: 1, isNewcomer })
    ? null
    : reasonFor(room, event, isNewcomer);
}

/** Anular o corregir puede devolver a alguien a una etapa que necesita más lugar. */
export function requireRoomToUndo(
  { state, script }: TurnDraft,
  target: ClinicalEvent,
  replacement: ClinicalEvent | null,
): void {
  const room = roomOf(state, script);
  const undone = engine.annul(state.projection, target.id);
  const [projection, used] = replacement
    ? [engine.ingest(undone, replacement).projection, { events: 1, receipts: 2 }]
    : [undone, { events: 0, receipts: 1 }];
  if (!hasRoomAfter(room, projection, used)) throw noRoom(room, target.patientId);
}

/** Una orden que no es un evento solo ocupa una recepción, y nunca una reservada. */
export function requireRoomForOrder({ state, script }: TurnDraft, patientId: string): void {
  const room = roomOf(state, script);
  if (room.receipts - 1 < room.kept) throw noRoom(room, patientId);
}

interface Use {
  readonly events: number;
  readonly receipts: number;
  readonly isNewcomer?: boolean;
}

/**
 * Lo que acerca a alguien a su salida, o avisa que empeoró, baja lo reservado: usa su propio lugar.
 * Todo lo demás tiene que dejar completo el de quienes ya están.
 */
function hasRoomAfter(
  room: Room,
  projection: Projection,
  { events, receipts, isNewcomer = false }: Use,
): boolean {
  const left = Math.min(room.events - events, room.receipts - receipts);
  if (left < 0) return false;
  const kept = keptForPeople(projection);
  return kept < room.kept || left >= kept + (isNewcomer ? MARGIN : 0);
}

function keptForPeople(projection: Projection): number {
  const worst = worstRejected(projection);
  let kept = 0;
  for (const [patientId, visits] of projection.episodes) {
    const visit = visits.at(-1);
    if (visit?.stage === 'arrived') kept += KEPT_WHILE_UNTRIAGED;
    if (visit?.stage === 'in_care') kept += 1;
    if (visit?.stage === 'waiting' && visit.triage) {
      const { category, at } = visit.triage;
      const later = worst.get(patientId)?.filter((triage) => triage.at >= at) ?? [];
      const current = Math.min(category, ...later.map((triage) => triage.category)) as Category;
      kept += 2 + worseningsFrom(current);
    }
  }
  return kept;
}

/** Triages que no cambiaron la categoría porque la persona ya tenía uno: por ejemplo, si empeoró. */
function worstRejected({ events, rejections }: Projection) {
  const triages = [...rejections].flatMap(([id, reason]) => {
    const event =
      reason === 'stage_already_recorded' ? events.find((known) => known.id === id) : undefined;
    return event?.kind === 'triage' ? [event] : [];
  });
  return Map.groupBy(triages, ({ patientId }) => patientId);
}

function reasonFor(room: Room, event: ClinicalEvent, isNewcomer = false): string {
  if (leftIn(room) <= 0) return fullTurnText(event);
  return isNewcomer ? noArrivalsText(event.patientId) : noChangesText(event.patientId);
}

function noRoom(room: Room, patientId: string): ApplicationError {
  const text = leftIn(room) <= 0 ? fullTurnText(null) : noChangesText(patientId);
  return new ApplicationError('limite_del_turno', text);
}
