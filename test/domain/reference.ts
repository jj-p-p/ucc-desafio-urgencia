import type { IncomingEvent } from '../../src/contract.ts';
import { officialTargets } from '../support/fixtures.ts';

/**
 * Cálculo aparte del motor, corto y sin ayuda de `src/domain`. Sin opciones sigue las reglas
 * elegidas; cada opción es una lectura descartada del enunciado. Solo sirve para la jornada
 * oficial: supone que los eventos vienen en orden y que nadie vuelve a ingresar.
 */
export interface Variant {
  waitSince?: 'arrival';
  /** Escala también con el doble exacto. */
  exactDouble?: boolean;
  /** Dentro de una categoría, por la hora en que cada persona entró en ella. */
  orderByEscalation?: boolean;
  saturationBy?: 'triage_category';
  oncePer?: 'clock_hour';
  evaluate?: 'every_minute';
}

interface Person {
  id: string;
  stage: 'arrived' | 'waiting' | 'in_care' | 'closed';
  arrivedAt: number;
  since: number;
  category: number;
  box: string | null;
}

const targets = officialTargets();
export const toMinute = (time: string): number => Date.parse(`${time}Z`) / 60_000;
const toTime = (minute: number): string => new Date(minute * 60_000).toISOString().slice(11, 16);

export function replay(events: readonly IncomingEvent[], variant: Variant = {}) {
  const people = new Map<string, Person>();
  const seen = new Set<string>();
  const alerts: number[] = [];
  const starts: Array<{ patientId: string; first: string | undefined; boxInUse: boolean }> = [];

  const doubleOf = (category: number) => 2 * (targets[`C${category}`] ?? 0);
  const crossing = (person: Person) =>
    person.since + doubleOf(person.category) + (variant.exactDouble ? 0 : 1);
  const escalated = (person: Person, at: number) => person.category >= 3 && at >= crossing(person);
  const effective = (person: Person, at: number) =>
    escalated(person, at) ? person.category - 1 : person.category;
  const waiting = () => [...people.values()].filter(({ stage }) => stage === 'waiting');

  const queueAt = (at: number) => {
    const order = (person: Person) =>
      variant.orderByEscalation && escalated(person, at) ? crossing(person) : person.since;
    return waiting()
      .sort(
        (a, b) =>
          effective(a, at) - effective(b, at) ||
          order(a) - order(b) ||
          a.arrivedAt - b.arrivedAt ||
          a.id.localeCompare(b.id),
      )
      .map((person) => ({
        paciente_id: person.id,
        categoria_efectiva: effective(person, at),
        escalada: escalated(person, at),
        motivo: escalated(person, at)
          ? `escalada de C${person.category} a C${person.category - 1}: ` +
            `espera ${at - person.since} min > 2 x ${doubleOf(person.category) / 2} min`
          : null,
      }));
  };

  const checkSaturation = (at: number) => {
    const count = waiting().filter(
      (person) =>
        (variant.saturationBy === 'triage_category' ? person.category : effective(person, at)) ===
        3,
    ).length;
    const last = alerts.at(-1);
    const recent =
      last !== undefined &&
      (variant.oncePer === 'clock_hour'
        ? Math.floor(at / 60) === Math.floor(last / 60)
        : at - last < 60);
    if (count >= 5 && !recent) alerts.push(at);
  };

  const apply = (event: IncomingEvent, at: number) => {
    const person = people.get(event.paciente_id);
    if (event.tipo === 'llegada') {
      if (person) return;
      people.set(event.paciente_id, {
        id: event.paciente_id,
        stage: 'arrived',
        arrivedAt: at,
        since: 0,
        category: 0,
        box: null,
      });
    } else if (event.tipo === 'triage' && person?.stage === 'arrived') {
      person.stage = 'waiting';
      person.since = variant.waitSince === 'arrival' ? person.arrivedAt : at;
      person.category = event.categoria;
    } else if (event.tipo === 'inicio_atencion' && person?.stage === 'waiting') {
      starts.push({
        patientId: person.id,
        first: queueAt(at)[0]?.paciente_id,
        boxInUse: [...people.values()].some(
          ({ stage, box }) => stage === 'in_care' && box === event.box,
        ),
      });
      person.stage = 'in_care';
      person.box = event.box;
    } else if (
      (event.tipo === 'alta' || event.tipo === 'hospitalizacion') &&
      person?.stage === 'in_care'
    ) {
      person.stage = 'closed';
    }
  };

  let now: number | null = null;
  for (const event of events) {
    if (seen.has(event.event_id)) continue;
    seen.add(event.event_id);
    const at = toMinute(event.fecha_hora);
    if (variant.evaluate === 'every_minute' && now !== null) {
      for (let minute = now + 1; minute < at; minute += 1) checkSaturation(minute);
    }
    now = at;
    apply(event, at);
    checkSaturation(at);
  }

  return {
    queueAt,
    alerts: alerts.map(toTime),
    starts,
    waiting: waiting().length,
    inCare: [...people.values()].filter(({ stage }) => stage === 'in_care').length,
  };
}

/** Lo ocurrido hasta el corte, incluido. */
export const until = (events: readonly IncomingEvent[], time: string): IncomingEvent[] =>
  events.filter(({ fecha_hora }) => fecha_hora <= time);
