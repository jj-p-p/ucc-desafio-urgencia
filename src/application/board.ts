import type {
  AssignmentView,
  BedSystemView,
  Board,
  BoardSummary,
  CategoryNumber,
  ClockView,
  QueueRow,
  SimulatorView,
  UnresolvedRow,
  UntriagedRow,
} from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import { RULES } from '../domain/rules.ts';
import type { Minute, UnresolvedCause } from '../domain/types.ts';
import { alertsOf } from './alerts.ts';
import { isOpen, pendingSince, visitOf } from './assignments.ts';
import { BACKGROUND } from './limits.ts';
import { originOf } from './origin.ts';
import type { AssignmentRecord } from './ports.ts';
import { unresolvedText } from './texts.ts';
import { endOf, isRunning, type TurnState } from './turn-state.ts';
import { assignmentView, recentEventView } from './views.ts';
import { visitToken } from './visits.ts';

const RECENT_EVENTS = 50;

const CAUSE_NAME: Readonly<Record<UnresolvedCause, UnresolvedRow['causa']>> = {
  duplicated_code: 'codigo_repetido',
  uncounted_triage: 'triage_sin_vigencia',
  missing_arrival: 'falta_llegada',
  missing_close: 'falta_cierre',
  more_urgent_triage: 'triage_mas_urgente',
  outside_window: 'fuera_de_ventana',
};

/** Todo lo que se deduce del estado. Lo demás depende de quién mira y de cuándo. */
export type BoardContent = Omit<Board, 'arranque' | 'version' | 'turno'>;

export function boardOf(
  state: TurnState,
  { scriptLength, timeScale }: { readonly scriptLength: number; readonly timeScale: number },
): BoardContent {
  const cola = queueRows(state, state.turn.clock);
  const esperando_triage = untriagedRows(state);
  const por_aclarar = unresolvedRows(state);
  const resumen = summaryOf(state, cola, esperando_triage.length, por_aclarar.length);
  return {
    reloj: clockView(state, scriptLength),
    resumen,
    siguiente_sin_box: cola.find(({ asignacion }) => asignacion === null)?.paciente_id ?? null,
    cola,
    esperando_triage,
    por_aclarar,
    en_atencion: [],
    boxes: [],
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
      visita: visit ? visitToken(visit) : '',
      evento_anulable: null,
      llamado: null,
      triage_corregido: null,
      paso_por_registrar: null,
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

/** Personas cuya visita actual está en esa etapa. */
function currentlyIn({ projection }: TurnState, stage: 'arrived' | 'in_care') {
  return [...projection.episodes.values()].flatMap((visits) =>
    visits.slice(-1).filter((episode) => episode.stage === stage),
  );
}

function untriagedRows(state: TurnState): UntriagedRow[] {
  return currentlyIn(state, 'arrived')
    .sort((a, b) => a.arrivedAt - b.arrivedAt || (a.patientId < b.patientId ? -1 : 1))
    .map((visit) => ({
      paciente_id: visit.patientId,
      hora_llegada: parser.formatTime(visit.arrivedAt),
      espera_min: state.turn.clock - visit.arrivedAt,
      visita: visitToken(visit),
      evento_anulable: null,
    }));
}

function unresolvedRows({ projection, turn }: TurnState): UnresolvedRow[] {
  return engine.unresolved(projection).map((person) => {
    const episode = engine.currentEpisode(projection, person.patientId);
    const ids = new Set(person.eventIds);
    const current = {
      careStartedAt: episode?.careStart?.at ?? null,
      category: episode?.triage?.category ?? null,
    };
    const events = projection.events.filter(({ id }) => ids.has(id));
    const decisive = events.find(
      (event) => event.kind === 'triage' && event.category === person.category,
    );
    return {
      paciente_id: person.patientId,
      causa: CAUSE_NAME[person.cause],
      categoria: person.category,
      desde: parser.formatTime(person.since),
      eventos: [...person.eventIds],
      mensaje: unresolvedText(person, events, current, turn.clock),
      visita: episode ? visitToken(episode) : null,
      hora_categoria: decisive ? parser.formatTime(decisive.at) : null,
      origen: originOf((decisive ?? events[0])?.id ?? ''),
    };
  });
}

function summaryOf(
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
    excedidos: queue.filter(isOverdue).length,
    pendientes_de_box: [...state.assignments.values()].filter(
      (record) => pendingSince(record.state) !== null,
    ).length,
    por_categoria: ([1, 2, 3, 4, 5] as const).map((categoria) => ({
      categoria,
      esperando: inCategory(categoria).length,
      excedidos: inCategory(categoria).filter(isOverdue).length,
    })),
    por_triage: [],
    saturacion: {
      esperando_c3: waiting,
      umbral: threshold,
      sobre_umbral: waiting >= threshold,
    },
  };
}

function clockView(state: TurnState, scriptLength: number): ClockView {
  const { turn } = state;
  return {
    hora: parser.formatTime(turn.clock),
    estado: isRunning(state) ? 'en_marcha' : 'en_pausa',
    velocidad: turn.speed,
    inicio: parser.formatTime(turn.startsAt),
    fin: parser.formatTime(endOf(turn)),
    eventos_por_reproducir: scriptLength - turn.scriptPosition,
    ultimo_evento_guion: null,
    aviso: null,
    salto: null,
  };
}

function bedSystemView({ bedSystem }: TurnState): BedSystemView {
  const { failures, lastSuccessAt } = bedSystem;
  const isDown = failures >= BACKGROUND.downAfterFailures;
  return {
    estado: isDown ? 'caido' : failures > 0 ? 'con_fallas' : 'disponible',
    fallas_seguidas: failures,
    ultimo_exito_en: lastSuccessAt,
    ultimo_box_a_las: null,
    desde: null,
  };
}

export function simulatorView({ turn }: TurnState, timeScale: number): SimulatorView {
  return { semilla: turn.seed, caido: turn.bedSystemDown, escala_de_tiempo: timeScale };
}
