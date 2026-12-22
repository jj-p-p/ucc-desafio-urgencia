import type {
  BatchReceipt,
  Board,
  CategoryNumber,
  EventReceipt,
  EventType,
  IncomingEvent,
  RecentEvent,
} from '../../../src/contract.ts';
import { clockTime } from './format.ts';
import * as T from './texts-views.ts';

export interface EventDraft {
  event_id: string;
  paciente_id: string;
  tipo: EventType;
  fecha_hora: string;
  categoria: CategoryNumber;
  box: string;
}

/** Deja solo los campos que corresponden al tipo. El servidor es quien valida. */
export function toIncomingEvent(draft: EventDraft): IncomingEvent {
  const base = {
    event_id: draft.event_id.trim(),
    paciente_id: draft.paciente_id.trim(),
    fecha_hora: draft.fecha_hora,
  };
  if (draft.tipo === 'triage') return { ...base, tipo: draft.tipo, categoria: draft.categoria };
  if (draft.tipo === 'inicio_atencion') return { ...base, tipo: draft.tipo, box: draft.box.trim() };
  return { ...base, tipo: draft.tipo };
}

export function factOf(event: IncomingEvent): string {
  if (event.tipo === 'triage') return T.FACT.triage(event.categoria);
  if (event.tipo === 'inicio_atencion') return T.FACT.atencion(event.box);
  return T.FACT[event.tipo];
}

/** `recent` names what else the event changed; the receipt only has its codes. */
export function receiptText(
  receipt: EventReceipt,
  event: IncomingEvent,
  recent: Board['eventos_recientes'],
): string {
  const { paciente_id } = event;
  const fact = factOf(event);
  const known = (ids: readonly string[]) =>
    ids.flatMap((id) => recent.find(({ event_id }) => event_id === id)?.evento ?? []);
  const parts: string[] = [];
  if (receipt.conflicto) parts.push(T.UI17);
  if (receipt.resultado === 'aceptado') {
    parts.push(T.RC9(fact, paciente_id, clockTime(event.fecha_hora)));
  } else if (receipt.resultado === 'rechazado') parts.push(receipt.motivo ?? '');
  else if (receipt.motivo) parts.push(T.RC11(receipt.motivo));
  else if (!receipt.conflicto) parts.push(T.RC10(fact, paciente_id));
  const { reconsiderados, invalidados } = receipt;
  if (reconsiderados.length > 0) {
    parts.push(T.RC12(paciente_id, known(reconsiderados).map(factOf), reconsiderados));
  }
  if (invalidados.length > 0) {
    const [first] = known(invalidados);
    parts.push(T.RC13(paciente_id, first ? factOf(first) : null, invalidados.length));
  }
  if (receipt.turno_simulado) parts.push(T.RC28);
  return parts.join(' ');
}

export function batchText(receipt: BatchReceipt): string {
  const { aceptados, duplicados, rechazados, resultados, invalidos, sin_procesar } = receipt;
  const reused = resultados.filter(({ conflicto }) => conflicto);
  const parts = [
    T.RC14(receipt.recibidos),
    T.RC14_RESULTS(aceptados, duplicados - reused.length, reused.length, rechazados),
  ];
  const rejected = resultados.find(({ resultado }) => resultado === 'rechazado');
  if (rejected?.motivo) parts.push(rejected.motivo);
  if (reused[0]) parts.push(`${reused[0].event_id}: ${T.UI17}`);
  const lost = [
    ...invalidos,
    ...(sin_procesar ? [{ linea: sin_procesar.desde_linea, mensaje: sin_procesar.mensaje }] : []),
  ];
  const [first] = lost;
  if (first) {
    const count = invalidos.length + (sin_procesar?.cantidad ?? 0);
    parts.push(T.RC15(count, first.linea, first.mensaje));
  }
  if (receipt.turno_simulado) parts.push(T.RC28);
  return parts.join(' ');
}

/** What changed since it was answered, or null if everything is the same. */
export function laterChange(event: RecentEvent): string | null {
  if (event.vigente.anulado) return T.UI16;
  const wasAccepted = event.codigo_rechazo === null;
  if (wasAccepted === event.vigente.aceptado) return null;
  return event.vigente.aceptado ? T.UI14 : T.UI15(event.vigente.motivo);
}

/**
 * Una clave por recepción, que no cambia al llegar otras. El mismo evento puede repetirse: se
 * numera del más antiguo al más nuevo. La lista viene del más nuevo al más antiguo.
 */
export function eventKeys(events: readonly RecentEvent[]): string[] {
  const seen = new Map<string, number>();
  return events
    .toReversed()
    .map(({ event_id }) => {
      const count = (seen.get(event_id) ?? 0) + 1;
      seen.set(event_id, count);
      return `${event_id}#${count}`;
    })
    .toReversed();
}
