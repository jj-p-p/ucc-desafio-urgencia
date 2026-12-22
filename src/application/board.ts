import type {
  AssignmentView,
  BedSystemView,
  Board,
  CareRow,
  ClockView,
  QueueRow,
  SimulatorView,
  UntriagedRow,
} from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Minute } from '../domain/types.ts';
import { alertsOf } from './alerts.ts';
import { categoryCorrections } from './annulments.ts';
import { isOpen, visitOf } from './assignments.ts';
import { boxViews } from './boxes.ts';
import { BACKGROUND } from './limits.ts';
import { wrongStepsInQueue } from './missing-steps.ts';
import type { AssignmentRecord } from './ports.ts';
import { exitView } from './stays.ts';
import { stopNotice } from './stops.ts';
import { summaryOf } from './summary.ts';
import { endOf, isRunning, type TurnState } from './turn-state.ts';
import { undoableEvents } from './undoable.ts';
import { unresolvedRows } from './unresolved.ts';
import { assignmentView, recentEventView } from './views.ts';
import { currentlyIn, visitToken } from './visits.ts';

const RECENT_EVENTS = 50;

/** Todo lo que se deduce del estado. Lo demás depende de quién mira y de cuándo. */
export type BoardContent = Omit<Board, 'arranque' | 'version' | 'turno'>;

export function boardOf(
  state: TurnState,
  { script, timeScale }: { readonly script: readonly ClinicalEvent[]; readonly timeScale: number },
): BoardContent {
  const cola = queueRows(state, state.turn.clock);
  const esperando_triage = untriagedRows(state);
  const por_aclarar = unresolvedRows(state);
  const resumen = summaryOf(state, cola, esperando_triage.length, por_aclarar.length);
  return {
    reloj: clockView(state, script),
    resumen,
    siguiente_sin_box: cola.find(({ asignacion }) => asignacion === null)?.paciente_id ?? null,
    cola,
    esperando_triage,
    por_aclarar,
    en_atencion: careRows(state),
    boxes: boxViews(state),
    alertas: alertsOf(state, cola, por_aclarar, resumen.saturacion.esperando_c3),
    sistema_camas: bedSystemView(state),
    simulador: simulatorView(state, timeScale),
    eventos_recientes: state.receipts
      .slice(-RECENT_EVENTS)
      .reverse()
      .map((record) => recentEventView(state, record)),
  };
}

export function queueRows(state: TurnState, at: Minute): QueueRow[] {
  const assignments = assignmentsInQueue(state);
  const undoable = undoableEvents(state.projection);
  const corrections = categoryCorrections(state);
  const wrongSteps = wrongStepsInQueue(state);
  return engine.queueAt(state.projection, at).map((entry) => {
    // Al consultar una hora pasada, la fila puede ser de una visita anterior.
    const visits = state.projection.episodes.get(entry.patientId) ?? [];
    const visit = visits.findLast(({ triage }) => triage?.at === entry.triagedAt);
    const isCurrentVisit = visit !== undefined && visit === visits.at(-1);
    return {
      paciente_id: entry.patientId,
      categoria_efectiva: entry.effectiveCategory,
      escalada: entry.escalation !== null,
      motivo: entry.escalationReason,
      posicion: entry.position,
      categoria_triage: entry.triageCategory,
      hora_triage: parser.formatTime(entry.triagedAt),
      espera_min: entry.waited,
      objetivo_min: entry.target,
      excedido_min: entry.overdue,
      asignacion: (isCurrentVisit && assignments.get(entry.patientId)) || null,
      visita: visit ? visitToken(state, visit) : '',
      evento_anulable: (isCurrentVisit && undoable.get(entry.patientId)) || null,
      llamado: null,
      triage_corregido: corrections.get(visit?.triage?.eventId ?? '') ?? null,
      paso_por_registrar: (isCurrentVisit && wrongSteps.get(entry.patientId)) || null,
    };
  });
}

/** Solicitudes abiertas de la visita actual de cada persona. */
function assignmentsInQueue(state: TurnState): Map<string, AssignmentView> {
  const { projection, assignments } = state;
  const found = new Map<string, AssignmentView>();
  for (const record of assignments.values()) {
    if (isOpen(record) && isForCurrentVisit(record)) {
      found.set(record.patientId, assignmentView(state, record));
    }
  }
  return found;

  function isForCurrentVisit({ patientId, arrivalId }: AssignmentRecord): boolean {
    const current = engine.currentEpisode(projection, patientId);
    return current?.arrivalId === visitOf(projection, arrivalId)?.arrivalId;
  }
}

function untriagedRows(state: TurnState): UntriagedRow[] {
  const undoable = undoableEvents(state.projection);
  return currentlyIn(state, 'arrived').map((visit) => ({
    paciente_id: visit.patientId,
    hora_llegada: parser.formatTime(visit.arrivedAt),
    espera_min: state.turn.clock - visit.arrivedAt,
    visita: visitToken(state, visit),
    evento_anulable: undoable.get(visit.patientId) ?? null,
  }));
}

function careRows(state: TurnState): CareRow[] {
  const { clock } = state.turn;
  const undoable = undoableEvents(state.projection);
  return currentlyIn(state, 'in_care').flatMap((visit) => {
    const { patientId, careStart, triage } = visit;
    if (!careStart || !triage) return [];
    return {
      paciente_id: patientId,
      visita: visitToken(state, visit),
      evento_anulable: undoable.get(patientId) ?? null,
      box: careStart.box,
      categoria_triage: triage.category,
      desde: parser.formatTime(careStart.at),
      minutos: clock - careStart.at,
      ...exitView(state, visit),
    };
  });
}

function clockView(state: TurnState, script: readonly ClinicalEvent[]): ClockView {
  const { turn, jump } = state;
  const pending = script.length - turn.scriptPosition;
  const lastEvent = script.at(-1);
  return {
    hora: parser.formatTime(turn.clock),
    estado: isRunning(state) ? 'en_marcha' : 'en_pausa',
    velocidad: turn.speed,
    inicio: parser.formatTime(turn.startsAt),
    fin: parser.formatTime(endOf(state)),
    eventos_por_reproducir: pending,
    ultimo_evento_guion: lastEvent ? parser.formatTime(lastEvent.at) : null,
    aviso: stopNotice(state, script),
    salto: jump && { desde: parser.formatTime(jump.from), hasta: parser.formatTime(jump.to) },
  };
}

function bedSystemView({ bedSystem, outages, lastBoxAt }: TurnState): BedSystemView {
  const { failures, lastSuccessAt } = bedSystem;
  const isDown = failures >= BACKGROUND.downAfterFailures;
  const changedAt = outages.at(-1)?.to ?? outages.at(-1)?.from ?? null;
  return {
    estado: isDown ? 'caido' : failures > 0 ? 'con_fallas' : 'disponible',
    fallas_seguidas: failures,
    ultimo_exito_en: lastSuccessAt,
    ultimo_box_a_las: lastBoxAt === null ? null : parser.formatTime(lastBoxAt),
    desde: changedAt === null ? null : parser.formatTime(changedAt),
  };
}

export function simulatorView({ turn }: TurnState, timeScale: number): SimulatorView {
  return { semilla: turn.seed, caido: turn.bedSystemDown, escala_de_tiempo: timeScale };
}
