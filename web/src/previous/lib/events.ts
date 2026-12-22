import type {
  BatchReceipt,
  CategoryNumber,
  EventReceipt,
  EventType,
  IncomingEvent,
  RecentEvent,
} from '../../../../src/contract.ts';
import { countLabel } from '../../lib/format.ts';
import { RESULT_LABEL } from './labels.ts';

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

export function receiptText(receipt: EventReceipt): string {
  const parts = [`${receipt.event_id}: ${RESULT_LABEL[receipt.resultado].toLowerCase()}.`];
  if (receipt.motivo) parts.push(receipt.motivo);
  if (receipt.conflicto) parts.push('Ya existía con otro contenido; se conserva el primero.');
  if (receipt.reconsiderados.length > 0) {
    parts.push(`Ahora se aceptan: ${receipt.reconsiderados.join(', ')}.`);
  }
  if (receipt.invalidados.length > 0) {
    parts.push(`Dejaron de valer: ${receipt.invalidados.join(', ')}.`);
  }
  return parts.join(' ');
}

export function batchText(receipt: BatchReceipt): string {
  const parts = [
    `${countLabel(receipt.recibidos, 'evento recibido', 'eventos recibidos')}:`,
    `${countLabel(receipt.aceptados, 'aceptado', 'aceptados')},`,
    `${countLabel(receipt.duplicados, 'repetido', 'repetidos')} y`,
    `${countLabel(receipt.rechazados, 'rechazado', 'rechazados')}.`,
  ];
  const rejected = receipt.resultados.find(({ resultado }) => resultado === 'rechazado');
  if (rejected) parts.push(`Primer rechazo, ${rejected.event_id}: ${rejected.motivo}`);
  const [first] = receipt.invalidos;
  if (first) {
    const lines = countLabel(receipt.invalidos.length, 'línea', 'líneas');
    parts.push(`${lines} sin leer; la primera es la ${first.linea}: ${first.mensaje}`);
  }
  if (receipt.sin_procesar) {
    const { desde_linea, cantidad, mensaje } = receipt.sin_procesar;
    const lines = countLabel(cantidad, 'línea', 'líneas');
    parts.push(`Sin guardar: ${lines} desde la ${desde_linea}. ${mensaje}`);
  }
  return parts.join(' ');
}

/** Qué cambió desde que se respondió, o null si todo sigue igual. */
export function laterChange(event: RecentEvent): string | null {
  const wasAccepted = event.codigo_rechazo === null;
  if (wasAccepted === event.vigente.aceptado) return null;
  if (event.vigente.aceptado) return 'Después se aceptó.';
  return `Después dejó de valer. ${event.vigente.motivo ?? ''}`.trim();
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
