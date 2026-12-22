import fc from 'fast-check';
import { expect, test } from 'vitest';
import type { Board, CategoryNumber, IncomingEvent } from '../../src/contract.ts';
import { engine } from '../../src/domain/engine.ts';
import { eventWindow, RULES } from '../../src/domain/rules.ts';
import { at } from '../domain/helpers.ts';
import {
  arrival,
  careStart,
  emptyTurn,
  errorCode,
  fullLog,
  memoryStore,
  startService,
  time,
  triage,
} from './support.ts';

const PATIENTS = ['P', 'Q', 'R', 'S', 'T', 'U', 'V'];

/** Personas con visitas completas que llegan en cualquier orden y a veces incompletas. */
const events = fc
  .array(
    fc.record({
      patient: fc.constantFrom(...PATIENTS),
      start: fc.integer({ min: 0, max: 200 }),
      gaps: fc.tuple(fc.nat(20), fc.nat(90), fc.nat(60)),
      category: fc.constantFrom<CategoryNumber>(1, 2, 3, 3, 3, 4, 5),
      steps: fc.subarray(['llegada', 'triage', 'inicio_atencion', 'alta'] as const, {
        minLength: 1,
      }),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .chain((visits) => fc.shuffledSubarray(visits.flatMap(toEvents), { minLength: 1 }));

function toEvents(
  visit: {
    patient: string;
    start: number;
    gaps: [number, number, number];
    category: CategoryNumber;
    steps: ReadonlyArray<'llegada' | 'triage' | 'inicio_atencion' | 'alta'>;
  },
  number: number,
): IncomingEvent[] {
  const [toTriage, toCare, toClose] = visit.gaps;
  const offsets = {
    llegada: 0,
    triage: toTriage,
    inicio_atencion: toTriage + toCare,
    alta: toTriage + toCare + toClose,
  };
  return visit.steps.map((tipo) => {
    const minute = visit.start + offsets[tipo];
    const hour = String(7 + Math.floor(minute / 60)).padStart(2, '0');
    const base = {
      event_id: `${tipo}-${number}`,
      paciente_id: visit.patient,
      fecha_hora: time(`${hour}:${String(minute % 60).padStart(2, '0')}`),
    };
    if (tipo === 'triage') return { ...base, tipo, categoria: visit.category };
    return tipo === 'inicio_atencion' ? { ...base, tipo, box: 'BOX-1' } : { ...base, tipo };
  });
}

const step = fc.oneof(
  { weight: 3, arbitrary: fc.record({ type: fc.constant('request' as const), who: fc.nat(6) }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant('down' as const), down: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('wait' as const), ms: fc.nat(40_000) }) },
);

type Step = typeof step extends fc.Arbitrary<infer Value> ? Value : never;

/** Una consulta de `GET /estado` falla justo antes de reiniciar. Lo encontró la propiedad. */
const FAILED_LOOKUP: [IncomingEvent[], Step[]] = [
  [arrival('L', '07:00'), triage('T', '07:00', 1), careStart('I', '07:00')],
  [
    { type: 'down', down: true },
    { type: 'request', who: 0 },
    { type: 'wait', ms: 9_200 },
  ],
];

/** La cola y las listas, sin lo que depende del sistema de camas. */
function clinicalPart({ cola, esperando_triage, por_aclarar, reloj }: Board) {
  return {
    cola: cola.map(({ asignacion: _, ...row }) => row),
    esperando_triage,
    por_aclarar,
    reloj,
  };
}

test('con cualquier secuencia: la cola no depende de las camas, hay una clave por espera y un reinicio no cambia nada', async () => {
  await fc.assert(
    fc.asyncProperty(events, fc.array(step, { maxLength: 40 }), async (incoming, steps) => {
      const service = startService({ store: memoryStore() });
      const { app, timers, beds, store } = service;
      const create = () => {
        const { turno_id } = app.createTurn({ datos: 'vacio', inicio: time('06:00') }).turno;
        app.controlClock(turno_id, { accion: 'pausar' });
        return turno_id;
      };
      const [turnId, calm] = [create(), create()];

      for (let index = 0; index < Math.max(incoming.length, steps.length); index++) {
        const event = incoming[index];
        if (event) expect(app.receive(turnId, event)).toEqual(app.receive(calm, event));
        const action = steps[index];
        const { cola } = app.board(turnId);
        const row = action?.type === 'request' ? cola[action.who % (cola.length || 1)] : undefined;
        if (row) {
          const { clave } = app.requestBox(turnId, row.paciente_id);
          if (row.asignacion) expect(clave).toBe(row.asignacion.clave);
          const after = app.board(turnId).cola.find((r) => r.paciente_id === row.paciente_id);
          expect(after?.asignacion?.clave).toBe(clave);
        } else if (action?.type === 'down') {
          app.controlSimulator(turnId, { caido: action.down });
        } else if (action?.type === 'wait') {
          await timers.advance(action.ms);
        }
        expect(clinicalPart(app.board(turnId))).toEqual(clinicalPart(app.board(calm)));
      }
      // Una clave recibe como máximo un box, y ninguna espera usó dos.
      const assignments = store.assignments(turnId);
      expect(new Set(beds.keys).size).toBeLessThanOrEqual(assignments.length);

      // Lo registrado y vigente es exactamente lo que se deduce de los eventos recibidos.
      const received = store.receipts(turnId).map(({ event }) => event);
      const clock = store.turns().find(({ id }) => id === turnId)?.clock ?? 0;
      const window = eventWindow(at('06:00'));
      const facts = engine.factsAt(engine.project(RULES, window, received), clock);
      expect([...store.activeFacts(turnId).keys()].sort()).toEqual(
        facts.map(({ key }) => key).sort(),
      );
      const notices = fullLog(app, turnId).filter(({ tipo }) => tipo === 'saturacion');
      const minutes = notices.map(({ registrada_a_las }) => at(registrada_a_las));
      for (const [index, minute] of minutes.entries()) {
        if (index > 0) expect(minute - (minutes[index - 1] ?? 0)).toBeGreaterThanOrEqual(60);
      }

      // Sin rondas en curso, lo que se ve antes y después de un reinicio es lo mismo.
      await timers.advance(800);
      const before = app.board(turnId);
      const metrics = app.metrics(turnId);
      const log = fullLog(app, turnId);
      const isBusy = before.cola.some(({ asignacion }) => asignacion?.estado === 'solicitando');
      if (isBusy) return;
      const { app: next } = service.restart();
      const { arranque, version, turno, sistema_camas, ...after } = next.board(turnId);
      expect(before).toMatchObject(after);
      // Las consultas de `GET /estado` no se guardan: con alguna, la cuenta de fallas puede cambiar,
      // pero nunca si está caído.
      const isDown = before.sistema_camas.estado === 'caido';
      expect(sistema_camas.estado === 'caido').toBe(isDown);
      if (beds.lookups === 0) expect(sistema_camas.estado).toBe(before.sistema_camas.estado);
      expect(next.metrics(turnId)).toEqual(metrics);
      expect(fullLog(next, turnId)).toEqual(log);
      expect([arranque, version > 0, turno.turno_id]).toEqual(['arranque-2', true, turnId]);
    }),
    { numRuns: 150, examples: [FAILED_LOOKUP] },
  );
}, 60_000);

test('con el sistema de camas caído, nadie que espera deja de verse', async () => {
  await fc.assert(
    fc.asyncProperty(events, async (incoming) => {
      const { app, turnId, timers } = emptyTurn({ store: memoryStore() });
      app.controlSimulator(turnId, { caido: true });
      for (const event of incoming) {
        app.receive(turnId, event);
        for (const { paciente_id } of app.board(turnId).cola) {
          errorCode(() => app.requestBox(turnId, paciente_id));
        }
        await timers.advance(5_000);
      }
      const board = app.board(turnId);
      const queued = board.cola.map(({ paciente_id }) => paciente_id);
      const untriaged = board.esperando_triage.map(({ paciente_id }) => paciente_id);
      for (const patientId of new Set(incoming.map(({ paciente_id }) => paciente_id))) {
        const { episodios, asignaciones } = app.patient(turnId, patientId);
        const stage = episodios.at(-1)?.etapa;
        expect(queued.includes(patientId)).toBe(stage === 'en_cola');
        expect(untriaged.includes(patientId)).toBe(stage === 'esperando_triage');
        // Quien pidió box y sigue esperando conserva su solicitud.
        if (stage === 'en_cola') expect(asignaciones).not.toHaveLength(0);
      }
    }),
    { numRuns: 100 },
  );
}, 60_000);
