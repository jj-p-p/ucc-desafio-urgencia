import type {
  Board,
  EventType,
  LocalDateTime,
  RecentEvent,
  UnresolvedRow,
} from '../../../src/contract.ts';
import type { DialogRequest, FactDraft } from '../turn.ts';
import { addMinutes, clockTime } from './format.ts';
import { isEnded } from './health.ts';
import * as T from './texts-views.ts';

export type UnclearStep =
  | { text: string; dialog: DialogRequest }
  /** Closes the row: nothing is missing. */
  | { text: string; aclara: readonly string[] }
  | { text: string; llegada: LocalDateTime }
  | { text: string; extiende: true };

const DAY_MIN = 24 * 60;

const FACT_OF: Readonly<Record<EventType, NonNullable<FactDraft['hecho']>>> = {
  llegada: 'llegada',
  triage: 'triage',
  inicio_atencion: 'atencion',
  alta: 'alta',
  hospitalizacion: 'hospitalizacion',
};

const eventsOf = (row: UnresolvedRow, recent: readonly RecentEvent[]) =>
  recent.filter(
    ({ event_id, evento }) =>
      row.eventos.includes(event_id) && evento.paciente_id === row.paciente_id,
  );

/** The fact that was refused, as the form of past facts needs it. */
function refusedFact(row: UnresolvedRow, board: Board): FactDraft {
  const { paciente_id } = row;
  const event = eventsOf(row, board.eventos_recientes).at(-1)?.evento;
  if (!event) {
    return { paciente_id, ...(row.categoria && { hecho: 'triage', categoria: row.categoria }) };
  }
  return {
    paciente_id,
    hecho: FACT_OF[event.tipo],
    ...(event.tipo === 'triage' && { categoria: event.categoria }),
    ...(event.tipo === 'inicio_atencion' && { box: event.box }),
  };
}

/**
 * Whether they came back: an arrival was refused too, so what is missing is the exit before it. Out
 * of the last 50 events there are only the hours: the arrival comes before its triage.
 */
function cameBack(row: UnresolvedRow, board: Board): boolean {
  if (row.visita === null) return false;
  const known = eventsOf(row, board.eventos_recientes);
  if (known.length === row.eventos.length) {
    return known.some(({ evento }) => evento.tipo === 'llegada');
  }
  return row.hora_categoria !== null && row.desde < row.hora_categoria;
}

/**
 * What to do with somebody whose data does not add up. The first one is the main button. With an
 * ended turn only what already happened can be registered.
 */
export function unclearSteps(row: UnresolvedRow, board: Board): UnclearStep[] {
  const { paciente_id, desde, eventos } = row;
  const ended = isEnded(board);
  const { inicio, fin } = board.reloj;
  const pastFact = (draft: FactDraft): UnclearStep => ({
    text: T.BD.pastFact,
    dialog: { tipo: 'hecho', draft: { paciente_id, ...draft } },
  });
  const move: UnclearStep = ended
    ? pastFact({ hecho: 'atencion' })
    : { text: T.BF.moveSomewhere, dialog: { tipo: 'pasar', paciente: paciente_id } };

  switch (row.causa) {
    case 'falta_llegada':
      return cameBack(row, board)
        ? [pastFact({ hecho: 'alta' })]
        : [{ text: T.BD.arrivalAt(clockTime(desde)), llegada: desde }];
    case 'falta_cierre':
      return [
        {
          text: T.BD.earlierDischarge,
          dialog: { tipo: 'salida_anterior', paciente: paciente_id, hora: desde },
        },
      ];
    case 'triage_mas_urgente': {
      if (row.origen === 'tablero') return [move];
      const other: FactDraft = { hecho: 'llegada', hora: row.hora_categoria ?? desde };
      return [move, { text: T.BD.arrival, dialog: { tipo: 'hecho', draft: other } }];
    }
    case 'fuera_de_ventana': {
      if (desde > fin && board.turno.datos !== 'en_vivo') {
        return [{ text: T.BD.extend, extiende: true }];
      }
      const possible = desde >= addMinutes(inicio, -DAY_MIN);
      return [pastFact({ ...refusedFact(row, board), ...(possible && { hora: desde }) })];
    }
    case 'triage_sin_vigencia':
      return ended
        ? [pastFact({ hecho: 'triage', ...(row.categoria && { categoria: row.categoria }) })]
        : [{ text: T.BD.triage, dialog: { tipo: 'triage', paciente: paciente_id } }];
    case 'codigo_repetido':
      return [
        { text: T.CF13.same, aclara: eventos },
        { text: T.BD.another, dialog: { tipo: 'otra_persona', paciente: paciente_id } },
      ];
    case 'salida_tras_anular':
      return [
        {
          text: T.BD.treated,
          dialog: { tipo: 'hecho', draft: { paciente_id, hecho: 'atencion' } },
        },
        { text: T.BD.stillWaiting, aclara: eventos },
      ];
    case 'evento_no_registrado':
      return [
        {
          text: T.BD.withItsTime,
          dialog: { tipo: 'hecho', draft: { ...refusedFact(row, board), hora: desde } },
        },
        { text: T.BD.clarified, aclara: eventos },
      ];
  }
}
