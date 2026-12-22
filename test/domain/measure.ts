/**
 * Mide cuánto tarda el motor. No es una prueba: los tiempos dependen del equipo.
 * Se ejecuta con `node test/domain/measure.ts`.
 */
import { cpus } from 'node:os';
import { LIMITS } from '../../src/application/limits.ts';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { Category, ClinicalEvent, Projection } from '../../src/domain/types.ts';
import { officialDay, WINDOW } from './helpers.ts';

const LIMIT = LIMITS.maxEventsPerTurn;

const empty = () => engine.empty(RULES, WINDOW);

/** Mediana y máximo de repetir `work`, en milisegundos. */
function measure(name: string, work: () => unknown, repetitions = 15): void {
  work();
  const times = Array.from({ length: repetitions }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  const median = times[Math.floor(repetitions / 2)] ?? 0;
  process.stdout.write(
    `${name.padEnd(62)} ${median.toFixed(2).padStart(8)} ${(times.at(-1) ?? 0).toFixed(2).padStart(8)}\n`,
  );
}

const receiveAll = (events: readonly ClinicalEvent[]): Projection =>
  events.reduce((projection, event) => engine.ingest(projection, event).projection, empty());

/** La jornada repetida con otras personas hasta llegar al tope de eventos únicos. */
function crowdedDay(): ClinicalEvent[] {
  const unique = engine.project(RULES, WINDOW, officialDay()).events;
  return Array.from({ length: LIMIT }, (_, index) => {
    const copy = Math.floor(index / unique.length);
    const event = unique[index % unique.length] as ClinicalEvent;
    return { ...event, id: `${event.id}-${copy}`, patientId: `${event.patientId}-${copy}` };
  }).sort((a, b) => a.at - b.at);
}

/** 1.000 personas esperando a la vez y nunca 5 en C3: la saturación se revisa en cada evento. */
function everyoneWaiting(sameMinute: boolean): ClinicalEvent[] {
  const people = Array.from({ length: LIMIT / 2 }, (_, index) => index);
  const at = (step: number) => WINDOW.from + (sameMinute ? 0 : 1 + Math.floor(step / 2));
  return [
    ...people.map(
      (n): ClinicalEvent => ({ id: `L${n}`, patientId: `P${n}`, kind: 'arrival', at: at(n) }),
    ),
    ...people.map(
      (n): ClinicalEvent => ({
        id: `T${n}`,
        patientId: `P${n}`,
        kind: 'triage',
        category: ((n % 2) + 1) as Category,
        at: at(people.length + n),
      }),
    ),
  ];
}

/** 400 personas esperando y otra con 300 visitas en un minuto, que obligan a reintentar. */
function visitsInOneMinute(): ClinicalEvent[] {
  const at = WINDOW.from + 1;
  const visits = Array.from({ length: 300 }, (_, n): ClinicalEvent[] => {
    const base = { patientId: 'VUELVE', at };
    return [
      { ...base, id: `VL${n}`, kind: 'arrival' },
      { ...base, id: `VT${n}`, kind: 'triage', category: 1 },
      { ...base, id: `VI${n}`, kind: 'care_start', box: 'BOX-1' },
      { ...base, id: `VA${n}`, kind: 'discharge' },
    ];
  }).flat();
  const waiting = everyoneWaiting(true).filter(({ patientId }) => Number(patientId.slice(1)) < 400);
  return [...waiting, ...visits];
}

process.stdout.write(`Node ${process.version}, ${cpus()[0]?.model.trim()}\n`);
process.stdout.write(
  `${'milisegundos'.padEnd(62)} ${'mediana'.padStart(8)} ${'máximo'.padStart(8)}\n`,
);

const official = officialDay();
measure('jornada oficial, rehacer (311 líneas)', () => engine.project(RULES, WINDOW, official));
measure('jornada oficial, recibida de a uno', () => receiveAll(official));

for (const [name, events] of [
  ['jornada x7', crowdedDay()],
  ['1.000 esperando', everyoneWaiting(false)],
  ['1.000 esperando, un solo minuto', everyoneWaiting(true)],
  ['300 visitas en un minuto', visitsInOneMinute()],
  ['1.000 esperando, al revés', everyoneWaiting(false).reverse()],
  ['300 visitas en un minuto, al revés', visitsInOneMinute().reverse()],
] as const) {
  const full = receiveAll(events);
  const lastAt = Math.max(...events.map((event) => event.at));
  const late: ClinicalEvent = { id: 'X', patientId: 'X', kind: 'arrival', at: WINDOW.from };
  const now = { ...late, at: WINDOW.to };
  measure(`${name}: rehacer 2.000 eventos`, () => engine.project(RULES, WINDOW, events));
  measure(`${name}: recibir uno al final`, () => engine.ingest(full, now));
  measure(`${name}: recibir uno atrasado`, () => engine.ingest(full, late));
  measure(`${name}: consultar la cola`, () => engine.queueAt(full, lastAt));
  measure(`${name}: calcular los hechos`, () => engine.factsAt(full, lastAt));
  measure(`${name}: por aclarar`, () => engine.unresolved(full));
  measure(`${name}: recibir los 2.000 de a uno`, () => receiveAll(events), 3);
}
