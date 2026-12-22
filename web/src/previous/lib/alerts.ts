import type { AlertType, AlertView, Board, QueueRow } from '../../../../src/contract.ts';

export interface AlertGroup {
  tipo: AlertType;
  alertas: AlertView[];
}

/**
 * Avisos de nivel 1 vigentes, juntos por tipo. Dentro de cada tipo, en el orden de la cola: llegan
 * del más nuevo al más antiguo y la banda, que nombra a pocos, dejaría fuera justo a quien sigue.
 */
export function bandGroups(alerts: readonly AlertView[], queue: readonly QueueRow[]): AlertGroup[] {
  const places = new Map(queue.map((row) => [row.paciente_id, row.posicion]));
  const place = ({ paciente_id }: AlertView) => places.get(paciente_id ?? '') ?? queue.length + 1;
  const groups = new Map<AlertType, AlertView[]>();
  for (const alert of alerts) {
    if (alert.nivel !== 1 || !alert.vigente) continue;
    groups.set(alert.tipo, [...(groups.get(alert.tipo) ?? []), alert]);
  }
  return [...groups].map(([tipo, alertas]) => ({
    tipo,
    alertas: alertas.toSorted((a, b) => place(a) - place(b)),
  }));
}

/** Nivel más urgente de los avisos vigentes de cada persona. */
export function levelsByPatient(alerts: readonly AlertView[]): Map<string, AlertView['nivel']> {
  const levels = new Map<string, AlertView['nivel']>();
  for (const { paciente_id, nivel, vigente } of alerts) {
    if (!vigente || paciente_id === null) continue;
    const known = levels.get(paciente_id);
    if (known === undefined || nivel < known) levels.set(paciente_id, nivel);
  }
  return levels;
}

const SPOKEN_ALERTS = 3;

/** Boxes confirmados desde el tablero anterior: la respuesta puede tardar minutos en llegar. */
function newBoxes(previous: Board, next: Board): string[] {
  const known = new Set(
    previous.cola
      .filter((row) => row.asignacion?.estado === 'asignado')
      .map((row) => row.paciente_id),
  );
  return next.cola.flatMap(({ paciente_id, asignacion }) =>
    asignacion?.estado === 'asignado' && !known.has(paciente_id)
      ? [`${asignacion.box} asignado a ${paciente_id}.`]
      : [],
  );
}

/**
 * Texto para el lector de pantalla: boxes confirmados y avisos de nivel 1 y 2 que no estaban antes.
 * Con el primer tablero, o al cambiar de turno, no hay nada nuevo que anunciar.
 */
export function announcementText(previous: Board | null, next: Board): string {
  if (previous?.turno.turno_id !== next.turno.turno_id) return '';
  const known = new Set(previous.alertas.map((alert) => alert.alerta_id));
  const fresh = next.alertas.filter(
    (alert) => alert.vigente && alert.nivel < 3 && !known.has(alert.alerta_id),
  );
  const spoken = fresh.slice(0, SPOKEN_ALERTS).map((alert) => alert.mensaje);
  const rest = fresh.length - spoken.length;
  if (rest > 0) spoken.push(`Y ${rest} ${rest === 1 ? 'aviso' : 'avisos'} más.`);
  return [...newBoxes(previous, next), ...spoken].join(' ');
}
