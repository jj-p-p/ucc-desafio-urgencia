import type { UnresolvedRow } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import type { ClearedEvents, ClinicalEvent, UnresolvedCause } from '../domain/types.ts';
import { originOf } from './origin.ts';
import { isReusedCode } from './refusals.ts';
import type { TurnState } from './turn-state.ts';
import { lostText, unresolvedText } from './unresolved-texts.ts';
import { visitToken } from './visits.ts';

const CAUSE_NAME: Readonly<Record<UnresolvedCause, UnresolvedRow['causa']>> = {
  duplicated_code: 'codigo_repetido',
  uncounted_triage: 'triage_sin_vigencia',
  missing_arrival: 'falta_llegada',
  missing_close: 'falta_cierre',
  more_urgent_triage: 'triage_mas_urgente',
  outside_window: 'fuera_de_ventana',
  closed_after_annulment: 'salida_tras_anular',
};

/** Eventos ya revisados, como los espera el dominio. */
export function clearedEvents({ orders }: TurnState): ClearedEvents {
  return new Set(
    orders.flatMap(({ order }) =>
      order.type === 'clarification'
        ? order.eventIds.map((eventId) => clearedKey(order.patientId, eventId))
        : [],
    ),
  );
}

export const clearedKey = (patientId: string, eventId: string) => `${patientId}:${eventId}`;

/** Para ordenar: quien no tiene triage va después de C5. */
const NO_CATEGORY = 6;

/** Una fila por persona, la más urgente: al resolverla aparece la otra, si había. */
export function unresolvedRows(state: TurnState): UnresolvedRow[] {
  const rows = [...rejectedRows(state), ...lostRows(state)].sort(
    (a, b) => urgency(a) - urgency(b) || compare(a.desde, b.desde),
  );
  const seen = new Set<string>();
  return rows.filter(({ paciente_id }) => {
    const isFirst = !seen.has(paciente_id);
    seen.add(paciente_id);
    return isFirst;
  });
}

const urgency = ({ categoria }: UnresolvedRow) => categoria ?? NO_CATEGORY;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function rejectedRows(state: TurnState): UnresolvedRow[] {
  const { projection, turn } = state;
  return engine.unresolved(projection, clearedEvents(state)).map((person) => {
    const visit = engine.currentEpisode(projection, person.patientId);
    const ids = new Set(person.eventIds);
    const events = projection.events.filter(({ id }) => ids.has(id));
    const decisive = events.find(
      (event) => event.kind === 'triage' && event.category === person.category,
    );
    // En una salida tras anular, la categoría es la que tiene en la cola.
    const decidedAt = decisive?.at ?? (person.category && visit?.triage?.at);
    return {
      paciente_id: person.patientId,
      causa: CAUSE_NAME[person.cause],
      categoria: person.category,
      desde: parser.formatTime(person.since),
      eventos: [...person.eventIds],
      mensaje: unresolvedText(person, {
        events,
        visit,
        window: projection.window,
        now: turn.clock,
      }),
      visita: visit && visitToken(state, visit),
      hora_categoria: decidedAt ? parser.formatTime(decidedAt) : null,
      origen: originOf((decisive ?? events[0])?.id ?? ''),
    };
  });
}

/**
 * Eventos que no se guardaron porque su código ya era de otra persona o de otro hecho. Salen cuando
 * esa persona tiene un registro aceptado del mismo tipo, de esa hora o posterior.
 */
function lostRows(state: TurnState): UnresolvedRow[] {
  const { projection, receipts, turn } = state;
  const conflicts = receipts.filter(({ receipt }) => receipt.conflicto);
  if (conflicts.length === 0) return [];
  const known = new Map(projection.events.map((event) => [event.id, event]));
  const subject = ({ kind, patientId }: ClinicalEvent) => `${kind}:${patientId}`;
  // En orden de hora: queda la última de cada persona y tipo.
  const latest = new Map(
    projection.events
      .filter(({ id }) => !projection.rejections.has(id) && !projection.annulled.has(id))
      .map((event) => [subject(event), event.at]),
  );
  const wasRecorded = (event: ClinicalEvent) =>
    (latest.get(subject(event)) ?? -Infinity) >= event.at;
  const cleared = clearedEvents(state);
  const lost = conflicts
    .map(({ event }) => event)
    .filter(
      (event) =>
        isReusedCode(event, known.get(event.id)) &&
        !wasRecorded(event) &&
        !cleared.has(clearedKey(event.patientId, event.id)),
    );

  return [...Map.groupBy(lost, ({ patientId }) => patientId)].map(([patientId, events]) => {
    const oldest = events.reduce((a, b) => (b.at < a.at ? b : a));
    const triage = events
      .filter((event) => event.kind === 'triage')
      .reduce<(ClinicalEvent & { kind: 'triage' }) | null>(
        (a, b) => (a === null || b.category < a.category ? b : a),
        null,
      );
    const visit = engine.currentEpisode(projection, patientId);
    return {
      paciente_id: patientId,
      causa: 'evento_no_registrado',
      categoria: triage?.category ?? null,
      desde: parser.formatTime(oldest.at),
      eventos: [...new Set(events.map(({ id }) => id))],
      mensaje: lostText(triage ?? oldest, visit, turn.clock),
      visita: visit && visitToken(state, visit),
      hora_categoria: triage && parser.formatTime(triage.at),
      origen: 'sistema',
    };
  });
}
