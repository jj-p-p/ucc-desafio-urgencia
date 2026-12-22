import type { BoardSummary, CategoryNumber, QueueRow, TriageSummary } from '../contract.ts';
import { RULES } from '../domain/rules.ts';
import { pendingSince } from './assignments.ts';
import { unconfirmedExits } from './stays.ts';
import type { TurnState } from './turn-state.ts';
import { currentlyIn } from './visits.ts';

const CATEGORIES = [1, 2, 3, 4, 5] as const;

export function summaryOf(
  state: TurnState,
  queue: readonly QueueRow[],
  untriaged: number,
  unresolved: number,
): BoardSummary {
  const { category, threshold } = RULES.saturation;
  const isOverdue = ({ excedido_min }: QueueRow) => excedido_min > 0;
  const inCategory = (categoria: CategoryNumber) =>
    queue.filter(({ categoria_efectiva }) => categoria_efectiva === categoria);
  const waiting = inCategory(category).length;
  return {
    esperando: queue.length,
    sin_triage: untriaged,
    por_aclarar: unresolved,
    en_atencion: currentlyIn(state, 'in_care').length,
    salidas_por_confirmar: unconfirmedExits(state),
    excedidos: queue.filter(isOverdue).length,
    pendientes_de_box: [...state.assignments.values()].filter(
      (record) => pendingSince(record.state) !== null,
    ).length,
    por_categoria: CATEGORIES.map((categoria) => ({
      categoria,
      esperando: inCategory(categoria).length,
      excedidos: inCategory(categoria).filter(isOverdue).length,
    })),
    por_triage: CATEGORIES.map((categoria) => triageSummary(queue, categoria)),
    saturacion: {
      esperando_c3: waiting,
      umbral: threshold,
      sobre_umbral: waiting >= threshold,
    },
  };
}

/** Por categoría de triage y no por la vigente: el objetivo de quien subió por espera no cambió. */
function triageSummary(queue: readonly QueueRow[], categoria: CategoryNumber): TriageSummary {
  const rows = queue.filter(({ categoria_triage }) => categoria_triage === categoria);
  const overdue = rows.filter(({ excedido_min }) => excedido_min > 0);
  const onTime = rows.find(({ excedido_min }) => excedido_min === 0);
  return {
    categoria,
    objetivo_min: RULES.targets[categoria],
    esperando: rows.length,
    excedidos: overdue.length,
    // Con el mismo triage, la cola las trae desde la que más espera.
    mas_excedida: overdue[0]?.paciente_id ?? null,
    proxima_a_exceder: onTime?.paciente_id ?? null,
  };
}
