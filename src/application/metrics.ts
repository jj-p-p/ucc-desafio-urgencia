import type {
  AttemptResult,
  CategoryMetrics,
  CategoryNumber,
  MetricsResponse,
} from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import { RULES } from '../domain/rules.ts';
import { pendingSince } from './assignments.ts';
import { isBedSystemFailure, type TurnState } from './turn-state.ts';

export function metricsOf(state: TurnState): MetricsResponse {
  const { projection, receipts, notices, turn } = state;
  const episodes = [...projection.episodes.values()].flat();
  const uniqueReceipts = receipts.filter(({ receipt }) => receipt.resultado !== 'duplicado');
  return {
    hora: parser.formatTime(turn.clock),
    eventos: {
      recibidos: receipts.length,
      aceptados: projection.events.length - projection.rejections.size - projection.annulled.size,
      duplicados: receipts.length - uniqueReceipts.length,
      rechazados: projection.rejections.size,
      atrasados: uniqueReceipts.filter(({ receipt }) => receipt.atrasado).length,
      en_conflicto: receipts.filter(({ receipt }) => receipt.conflicto).length,
      anulados: projection.annulled.size,
    },
    esperas: ([1, 2, 3, 4, 5] as const).map((category) => waitMetrics(state, category)),
    escalamientos: episodes.filter(
      (episode) => engine.escalationOf(RULES, episode, turn.clock) !== null,
    ).length,
    alertas_saturacion: notices.filter(({ type }) => type === 'saturacion').length,
    camas: bedMetrics(state),
  };
}

function waitMetrics({ projection, turn }: TurnState, category: CategoryNumber): CategoryMetrics {
  const target = RULES.targets[category];
  const attended = [...projection.episodes.values()]
    .flat()
    .flatMap(({ triage, careStart }) =>
      triage?.category === category && careStart ? [careStart.at - triage.at] : [],
    );
  const waiting = engine
    .queueAt(projection, turn.clock)
    .filter(({ triageCategory }) => triageCategory === category);
  return {
    categoria: category,
    esperando: waiting.length,
    excedidos_esperando: waiting.filter(({ overdue }) => overdue > 0).length,
    atendidos: attended.length,
    atendidos_fuera_de_objetivo: attended.filter((waited) => waited > target).length,
    espera_mediana_min: percentile(attended, 50),
    espera_p90_min: percentile(attended, 90),
  };
}

function bedMetrics({ assignments, attempts, turn }: TurnState): MetricsResponse['camas'] {
  const requests = [...assignments.values()];
  const allAttempts = [...attempts.values()].flat();
  const pending = requests.flatMap(({ state }) => pendingSince(state) ?? []);
  const countResult = (wanted: AttemptResult) =>
    allAttempts.filter(({ result }) => result === wanted).length;
  const untilBox = requests.flatMap(({ requestedInstant, confirmedInstant }) =>
    confirmedInstant ? [Date.parse(confirmedInstant) - Date.parse(requestedInstant)] : [],
  );
  return {
    solicitudes: requests.length,
    intentos: allAttempts.length,
    reintentos: allAttempts.filter(({ attempt }) => attempt > 1).length,
    intentos_por_resultado: {
      asignado: countResult('asignado'),
      no_disponible: countResult('no_disponible'),
      tiempo_agotado: countResult('tiempo_agotado'),
      error_de_red: countResult('error_de_red'),
      respuesta_invalida: countResult('respuesta_invalida'),
      rechazado: countResult('rechazado'),
      interrumpido: countResult('interrumpido'),
    },
    rondas: requests.reduce((total, { rounds }) => total + rounds, 0),
    rondas_agotadas: allAttempts.filter(
      ({ attempt, result }) => attempt === 3 && isBedSystemFailure(result),
    ).length,
    pendientes: pending.length,
    pendiente_mas_antiguo_min: pending.length === 0 ? null : turn.clock - Math.min(...pending),
    boxes_sin_uso: requests.filter(
      ({ state }) => state.status === 'closed' && state.usedBox !== undefined,
    ).length,
    hasta_box_ms: { mediana: percentile(untilBox, 50), p95: percentile(untilBox, 95) },
  };
}

/** Por rango más cercano: siempre es un valor que ocurrió. Null si no hay datos. */
export function percentile(values: readonly number[], percent: number): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil((percent / 100) * sorted.length) - 1] ?? null;
}
