import type { AlertType, AlertView, QueueRow, UnresolvedRow } from '../contract.ts';
import { sameBox } from '../domain/boxes.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import { RULES } from '../domain/rules.ts';
import type { ClinicalEvent } from '../domain/types.ts';
import { assignmentText, unusedBoxText } from './assignment-texts.ts';
import { visibleStatus } from './assignments.ts';
import { BACKGROUND } from './limits.ts';
import type { AssignmentRecord, LogRecord } from './ports.ts';
import { BED_SYSTEM_DOWN, endedAt, type TurnState } from './turn-state.ts';

/** Avisos sin vigencia que se muestran además de los vigentes. */
const PAST_ALERTS = 50;

type Triage = Extract<ClinicalEvent, { kind: 'triage' }>;
type RequestsByPatient = ReadonlyMap<string, readonly AssignmentRecord[]>;

type NoticeType = Exclude<AlertType, 'por_aclarar'>;

const ASSIGNMENT_ALERT: Readonly<Record<string, NoticeType>> = {
  pendiente_de_box: 'pendiente_de_box',
  requiere_revision: 'requiere_revision',
  box_sin_uso: 'box_sin_uso',
  [BED_SYSTEM_DOWN]: 'sistema_camas_caido',
};

const LEVEL: Readonly<Record<NoticeType, AlertView['nivel']>> = {
  sistema_camas_caido: 1,
  pendiente_de_box: 1,
  requiere_revision: 1,
  tiempo_excedido: 2,
  box_sin_uso: 2,
  saturacion: 2,
  escalamiento: 3,
  evento_rechazado: 3,
  evento_en_conflicto: 3,
};

/**
 * Los avisos salen de la bitácora, así que un reinicio no los pierde ni los repite. Si siguen
 * vigentes se decide con el estado actual. «Por aclarar» se deduce de la proyección.
 */
export function alertsOf(
  state: TurnState,
  queue: readonly QueueRow[],
  unresolved: readonly UnresolvedRow[],
  waitingInC3: number,
): AlertView[] {
  const triages = new Map<string, Triage>();
  for (const event of state.projection.events) {
    if (event.kind === 'triage') triages.set(event.id, event);
  }
  const requests = Map.groupBy(state.assignments.values(), ({ patientId }) => patientId);
  const isCurrent = currentNotices(state, triages, requests, waitingInC3);
  const current: AlertView[] = unresolved.map(unresolvedAlert);
  const past: AlertView[] = [];
  for (const entry of state.notices.toReversed()) {
    const isActive = isCurrent(entry);
    if (!isActive && past.length === PAST_ALERTS) continue;
    const alert = noticeAlert(entry, triages, isActive);
    if (isActive) current.push({ ...alert, mensaje: currentText(state, requests, entry) });
    else past.push(alert);
  }
  const place = placeInQueue(queue);
  // La pantalla solo nombra a los primeros: quien sigue en la cola no puede quedar detrás de un aviso
  // más nuevo. El orden es estable: en lo demás van primero los vigentes y los más recientes.
  current.sort((a, b) => place(a) - place(b));
  return [...current, ...past].sort((a, b) => a.nivel - b.nivel);
}

/** Primero lo que afecta a todos y a quienes la cola no muestra bien; al final, quien ya no espera. */
function placeInQueue(queue: readonly QueueRow[]): (alert: AlertView) => number {
  const places = new Map(queue.map(({ paciente_id, posicion }) => [paciente_id, posicion]));
  return ({ tipo, paciente_id }) =>
    tipo === 'por_aclarar' || paciente_id === null
      ? 0
      : (places.get(paciente_id) ?? queue.length + 1);
}

/** El tipo de aviso se llama igual que el de la entrada, salvo en las solicitudes de box. */
function alertTypeOf({ type, to }: LogRecord): NoticeType {
  const status = type === 'asignacion' && to ? ASSIGNMENT_ALERT[to] : undefined;
  return status ?? (type as NoticeType);
}

function noticeAlert(
  entry: LogRecord,
  triages: ReadonlyMap<string, Triage>,
  vigente: boolean,
): AlertView {
  const tipo = alertTypeOf(entry);
  const isOverdueC1 = tipo === 'tiempo_excedido' && triageOf(entry, triages)?.category === 1;
  return {
    alerta_id: `bitacora-${entry.sequence}`,
    tipo,
    nivel: isOverdueC1 ? 1 : LEVEL[tipo],
    hora: parser.formatTime(entry.at),
    paciente_id: entry.patientId,
    mensaje: entry.detail,
    vigente,
  };
}

/** Lo que hay que hacer depende de ahora, así que no se guarda en la bitácora. */
function currentText(state: TurnState, requests: RequestsByPatient, entry: LogRecord): string {
  const request = requestOf(requests, entry);
  if (!request) return entry.detail;
  return request.state.status === 'orphaned'
    ? unusedBoxText(request.state, request.patientId, peopleIn(state, request.state.box))
    : assignmentText(request.state, request.patientId, endedAt(state.turn));
}

function peopleIn({ projection }: TurnState, box: string): string[] {
  return [...projection.episodes.values()].flatMap((visits) => {
    const visit = visits.at(-1);
    return visit?.stage === 'in_care' && visit.careStart && sameBox(visit.careStart.box, box)
      ? [visit.patientId]
      : [];
  });
}

/**
 * La solicitud de la que habla un aviso, si sigue en ese estado. No se mira la frase: cambiarla no
 * puede apagar los avisos ya guardados. Una persona puede tener dos boxes sin uso, de dos visitas:
 * los distingue el box, que siempre va primero.
 */
function requestOf(
  requests: RequestsByPatient,
  { patientId, to, detail }: LogRecord,
): AssignmentRecord | undefined {
  return requests
    .get(patientId ?? '')
    ?.find(
      ({ state }) =>
        visibleStatus(state) === to &&
        (state.status !== 'orphaned' || detail.startsWith(`${state.box} `)),
    );
}

function unresolvedAlert(row: UnresolvedRow): AlertView {
  const { paciente_id, causa, categoria, eventos, desde, mensaje } = row;
  return {
    // Si cambia la causa o la urgencia es otro aviso: hay que volver a mirarlo.
    alerta_id: ['por_aclarar', paciente_id, causa, categoria, eventos[0]].join(':'),
    tipo: 'por_aclarar',
    nivel: categoria !== null && categoria <= 2 ? 1 : 2,
    hora: desde,
    paciente_id,
    mensaje,
    vigente: true,
  };
}

/** Los hechos de espera se identifican por su triage: `overdue:EV-1`, `escalation:EV-1`. */
function triageOf(
  { factKey }: LogRecord,
  triages: ReadonlyMap<string, Triage>,
): Triage | undefined {
  return factKey === null ? undefined : triages.get(factKey.slice(factKey.indexOf(':') + 1));
}

/** Arma la pregunta «¿sigue vigente este aviso?» para el estado dado. */
function currentNotices(
  state: TurnState,
  triages: ReadonlyMap<string, Triage>,
  requests: RequestsByPatient,
  waitingInC3: number,
): (entry: LogRecord) => boolean {
  const { projection, activeFacts, notices, bedSystem } = state;
  const isActiveFact = ({ factKey, sequence }: LogRecord) =>
    factKey !== null && activeFacts.get(factKey) === sequence;
  const subjectOf = (entry: LogRecord) => {
    // El de saturación cambia de texto con la cuenta, pero es el mismo.
    if (entry.type === 'saturacion') return entry.type;
    return entry.type === 'asignacion'
      ? `${entry.type}:${entry.to}:${requestOf(requests, entry)?.key}`
      : `${entry.type}:${entry.detail}`;
  };
  // El mismo aviso otra vez reemplaza al anterior.
  const latest = new Map(notices.map((entry) => [subjectOf(entry), entry]));
  const isLatest = (entry: LogRecord) => latest.get(subjectOf(entry)) === entry;

  return (entry) => {
    switch (entry.type) {
      case 'evento_rechazado':
        return isActiveFact(entry);
      case 'tiempo_excedido':
      case 'escalamiento': {
        const triage = triageOf(entry, triages);
        const episode = triage && engine.currentEpisode(projection, triage.patientId);
        return (
          isActiveFact(entry) &&
          episode?.stage === 'waiting' &&
          episode.triage?.eventId === triage?.id
        );
      }
      case 'saturacion':
        return waitingInC3 >= RULES.saturation.threshold && isLatest(entry);
      case 'asignacion':
        if (entry.to === BED_SYSTEM_DOWN) {
          return bedSystem.failures >= BACKGROUND.downAfterFailures && isLatest(entry);
        }
        return requestOf(requests, entry) !== undefined && isLatest(entry);
      default:
        // Un conflicto no se resuelve: queda como información.
        return isLatest(entry);
    }
  };
}
