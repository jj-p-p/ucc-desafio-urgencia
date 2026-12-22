import { engine } from '../../src/domain/engine.ts';
import { parser } from '../../src/domain/parse.ts';
import { eventWindow, RULES } from '../../src/domain/rules.ts';
import type {
  Category,
  ClinicalEvent,
  IngestResult,
  Minute,
  Projection,
} from '../../src/domain/types.ts';
import { officialEvents } from '../support/fixtures.ts';

/** `at('09:05')` es ese minuto del 16 de diciembre; también acepta la fecha completa. */
export function at(time: string): Minute {
  const parsed = parser.parseTime(time.includes('T') ? time : `2026-12-16T${time}`);
  if (!parsed.ok) throw new Error(`Hora de prueba inválida: ${time}`);
  return parsed.value;
}

export const clock = (minute: Minute): string => parser.formatTime(minute).slice(11);

export const WINDOW = eventWindow(at('06:00'));

/** Jornada oficial en el orden del archivo, con sus repetidos. */
export function officialDay(): ClinicalEvent[] {
  return officialEvents().map((event) => {
    const parsed = parser.parseEvent(event);
    if (!parsed.ok) throw new Error(`${event.event_id}: ${parsed.issues.join('; ')}`);
    return parsed.value;
  });
}

export const arrival = (id: string, time: string, patientId = 'P'): ClinicalEvent => ({
  id,
  patientId,
  at: at(time),
  kind: 'arrival',
});

export const triage = (
  id: string,
  time: string,
  category: Category,
  patientId = 'P',
): ClinicalEvent => ({ id, patientId, at: at(time), kind: 'triage', category });

export const careStart = (
  id: string,
  time: string,
  patientId = 'P',
  box = 'BOX-1',
): ClinicalEvent => ({ id, patientId, at: at(time), kind: 'care_start', box });

export const discharge = (id: string, time: string, patientId = 'P'): ClinicalEvent => ({
  id,
  patientId,
  at: at(time),
  kind: 'discharge',
});

export const hospitalization = (id: string, time: string, patientId = 'P'): ClinicalEvent => ({
  id,
  patientId,
  at: at(time),
  kind: 'hospitalization',
});

export const project = (...events: ClinicalEvent[]): Projection =>
  engine.project(RULES, WINDOW, events);

export const empty = (): Projection => engine.empty(RULES, WINDOW);

/** Recibe los eventos uno por uno, en el orden dado, y devuelve el resultado del último. */
export function receive(first: ClinicalEvent, ...rest: ClinicalEvent[]): IngestResult {
  return rest.reduce(
    (result, event) => engine.ingest(result.projection, event),
    engine.ingest(empty(), first),
  );
}

/** La cola en una forma corta: `P C2`. */
export const queue = (projection: Projection, time: string): string[] =>
  engine
    .queueAt(projection, at(time))
    .map(({ patientId, effectiveCategory }) => `${patientId} C${effectiveCategory}`);
