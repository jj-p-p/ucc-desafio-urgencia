import type {
  AssignmentView,
  EpisodeView,
  EventReceipt,
  IncomingEvent,
  LogEntryView,
  Origin,
  RecentEvent,
  RejectionCode,
} from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import { RULES } from '../domain/rules.ts';
import type {
  ClinicalEvent,
  Episode,
  IngestResult,
  Minute,
  Projection,
  RejectionReason,
} from '../domain/types.ts';
import { pendingSince, STATUS_NAME } from './assignments.ts';
import { STAGE_NAME } from './journal.ts';
import { originOf } from './origin.ts';
import type { AssignmentRecord, LogRecord, ReceiptRecord } from './ports.ts';
import { conflictReason, contextOf, rejectionText, storedRejectionText } from './refusals.ts';
import type { TurnState } from './turn-state.ts';
import { visitToken } from './visits.ts';

/** Traducción de los registros internos a los tipos del contrato. */

const REJECTION_CODE: Readonly<Record<RejectionReason, RejectionCode>> = {
  no_arrival: 'sin_llegada',
  no_triage: 'sin_triage',
  no_care_start: 'sin_atencion',
  stage_already_recorded: 'etapa_ya_registrada',
  episode_closed: 'episodio_cerrado',
  outside_window: 'fuera_de_ventana',
};

const { formatTime } = parser;

function formatOptional(at: Minute | undefined | null): string | null {
  return at === undefined || at === null ? null : formatTime(at);
}

/** Código y motivo de un rechazo, o ambos en null. */
function rejectionView(
  reason: RejectionReason | null,
  event: ClinicalEvent,
  projection: Projection,
  now: Minute,
) {
  return {
    codigo_rechazo: reason && REJECTION_CODE[reason],
    motivo: reason && rejectionText(reason, event, contextOf(projection, event, now)),
  };
}

const OUTCOME_NAME = {
  accepted: 'aceptado',
  duplicate: 'duplicado',
  rejected: 'rechazado',
} as const;

export function receiptOf(event: ClinicalEvent, result: IngestResult, now: Minute): EventReceipt {
  const { projection, reason, conflict } = result;
  const rejection = rejectionView(reason, event, projection, now);
  return {
    event_id: event.id,
    resultado: OUTCOME_NAME[result.outcome],
    atrasado: result.late,
    conflicto: conflict,
    ...rejection,
    // Lo que se envió no es lo que se conserva: el motivo del original no le sirve a quien envía.
    motivo: conflict ? conflictReason(event, projection) : rejection.motivo,
    reconsiderados: [...result.reconsidered],
    invalidados: [...result.invalidated],
  };
}

export function recentEventView(
  { projection, turn }: TurnState,
  record: ReceiptRecord,
): RecentEvent {
  const { event, receipt } = record;
  const reason = projection.rejections.get(event.id) ?? null;
  const isAnnulled = projection.annulled.has(event.id);
  return {
    ...receipt,
    evento: incomingEventOf(event),
    vigente: {
      aceptado: reason === null && !isAnnulled,
      codigo_rechazo: reason && REJECTION_CODE[reason],
      motivo:
        reason && storedRejectionText(reason, event, contextOf(projection, event, turn.clock)),
      anulado: isAnnulled,
    },
    origen: originOf(event.id),
  };
}

function incomingEventOf(event: ClinicalEvent): IncomingEvent {
  const base = {
    event_id: event.id,
    paciente_id: event.patientId,
    fecha_hora: formatTime(event.at),
  };
  switch (event.kind) {
    case 'arrival':
      return { ...base, tipo: 'llegada' };
    case 'triage':
      return { ...base, tipo: 'triage', categoria: event.category };
    case 'care_start':
      return { ...base, tipo: 'inicio_atencion', box: event.box };
    case 'discharge':
      return { ...base, tipo: 'alta' };
    case 'hospitalization':
      return { ...base, tipo: 'hospitalizacion' };
  }
}

export function assignmentView(
  { attempts }: TurnState,
  { key, patientId, state, rounds, requestedAt }: AssignmentRecord,
): AssignmentView {
  const own = attempts.get(key) ?? [];
  return {
    clave: key,
    paciente_id: patientId,
    estado: STATUS_NAME[state.status],
    box: 'box' in state ? state.box : null,
    rondas: rounds,
    intento_actual: state.status === 'requesting' ? state.attempt || null : null,
    intentos_totales: own.length,
    ultimo_resultado: own.findLast(({ result }) => result !== null)?.result ?? null,
    solicitada_en: formatTime(requestedAt),
    pendiente_desde: formatOptional(pendingSince(state)),
  };
}

export function logEntryView(entry: LogRecord): LogEntryView {
  return {
    secuencia: entry.sequence,
    tipo: entry.type,
    hora: formatTime(entry.at),
    registrada_a_las: formatTime(entry.turnClock),
    registrada_en: entry.recordedAt,
    paciente_id: entry.patientId,
    estado_anterior: entry.from,
    estado_nuevo: entry.to,
    detalle: entry.detail,
    corrige: entry.corrects,
    origen: entryOrigin(entry),
  };
}

function entryOrigin({ type, factKey }: LogRecord): Origin | null {
  if (type === 'anulacion' || type === 'aclaracion') return 'tablero';
  // `transition:EV-1` y `rejection:EV-1:no_arrival`: los demás hechos los deduce el servicio.
  const [fact, eventId] = factKey?.split(':') ?? [];
  return eventId && (fact === 'transition' || fact === 'rejection') ? originOf(eventId) : null;
}

export function episodeView(state: TurnState, episode: Episode): EpisodeView {
  const { triage, careStart } = episode;
  const escalation = engine.escalationOf(RULES, episode, state.turn.clock);
  return {
    episodio: episode.number,
    etapa: STAGE_NAME[episode.stage],
    hora_llegada: formatTime(episode.arrivedAt),
    hora_triage: formatOptional(triage?.at),
    categoria_triage: triage?.category ?? null,
    categoria_efectiva: escalation?.to ?? triage?.category ?? null,
    hora_escalamiento: formatOptional(escalation?.crossedAt),
    hora_atencion: formatOptional(careStart?.at),
    box: careStart?.box ?? null,
    hora_cierre: formatOptional(episode.closedAt),
    visita: visitToken(state, episode),
  };
}
