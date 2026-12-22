import { expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { ClinicalEvent } from '../../src/domain/types.ts';
import { acceptanceExamples } from '../support/fixtures.ts';
import { at, clock, officialDay, WINDOW } from './helpers.ts';

const { criterios_1_y_2: morning, dia_completo: fullDay } = acceptanceExamples();
const day = officialDay();

const upTo = (time: string): ClinicalEvent[] => day.filter((event) => event.at <= at(time));

/** Recibe los eventos de a uno, como lo hace el servicio. */
function receiveAll(events: readonly ClinicalEvent[]) {
  let projection = engine.empty(RULES, WINDOW);
  const outcomes = { accepted: 0, duplicate: 0, rejected: 0 };
  for (const event of events) {
    const result = engine.ingest(projection, event);
    outcomes[result.outcome] += 1;
    projection = result.projection;
  }
  return { projection, outcomes };
}

test('criterios 1 y 2: cola de las 11:05, con el motivo del escalamiento', () => {
  const people = morning.cola_esperada.map(({ paciente_id }) => paciente_id);
  const { projection } = receiveAll(upTo(morning.corte));
  const queue = engine
    .queueAt(projection, at(morning.corte))
    .filter(({ patientId }) => people.includes(patientId))
    .map((entry) => ({
      paciente_id: entry.patientId,
      categoria_efectiva: entry.effectiveCategory,
      escalada: entry.escalation !== null,
      motivo: entry.escalationReason,
    }));
  expect(queue).toEqual(morning.cola_esperada);
});

test('día completo: cola, repetidos y rechazos al procesar hasta las 12:00', () => {
  const events = upTo(fullDay.corte);
  expect(events).toHaveLength(fullDay.eventos_hasta_el_corte);

  const { projection, outcomes } = receiveAll(events);
  expect(outcomes).toEqual({ accepted: 152, duplicate: 5, rejected: 4 });
  expect(outcomes.duplicate).toBe(fullDay.duplicados_ignorados);
  expect([...projection.rejections.keys()]).toEqual(fullDay.rechazados);

  const queue = engine.queueAt(projection, at(fullDay.corte)).map((entry) => ({
    paciente_id: entry.patientId,
    categoria_efectiva: entry.effectiveCategory,
    escalada: entry.escalation !== null,
  }));
  expect(queue).toEqual(fullDay.cola_esperada);
});

test('la cola de las 12:00 se puede consultar después, con la jornada completa', () => {
  const { projection } = receiveAll(day);
  const queue = engine
    .queueAt(projection, at(fullDay.corte))
    .map(({ patientId, effectiveCategory }) => [patientId, effectiveCategory]);
  expect(queue).toEqual(
    fullDay.cola_esperada.map(({ paciente_id, categoria_efectiva }) => [
      paciente_id,
      categoria_efectiva,
    ]),
  );
});

test('las 11 alertas de saturación del día, a su hora', () => {
  const { projection } = receiveAll(day);
  expect(projection.saturationAlerts.map((alert) => `2026-12-16T${clock(alert.at)}`)).toEqual(
    fullDay.alertas_saturacion_a_lo_largo_del_dia,
  );
  expect(fullDay.alertas_saturacion_a_lo_largo_del_dia).toHaveLength(11);
});

test('cada rechazo oficial tiene su causa', () => {
  expect([...receiveAll(day).projection.rejections]).toEqual([
    ['EV-9001', 'no_arrival'],
    ['EV-9003', 'no_triage'],
    ['EV-9004', 'no_arrival'],
    ['EV-0111', 'stage_already_recorded'],
  ]);
});

test('EV-9004: PAC-242 está por aclarar desde su triage hasta que se registra su llegada', () => {
  const unresolvedAt = (time: string) =>
    engine.unresolved(receiveAll(upTo(time)).projection).map(({ patientId }) => patientId);
  expect(unresolvedAt('09:29')).toEqual([]);
  expect(unresolvedAt('09:30')).toEqual(['PAC-242']);
  expect(unresolvedAt('10:11')).toEqual(['PAC-242']);
  expect(unresolvedAt('10:12')).toEqual([]);
  // Su triage válido es C5 y el rechazado era C3, pero ese es anterior a la llegada.
  expect(unresolvedAt('10:18')).toEqual([]);
});

test('la primera saturación cambia de las 07:22 a las 07:14 si EV-0025 llega atrasado', () => {
  const delayed = day.find(({ id }) => id === 'EV-0025');
  if (!delayed) throw new Error('Falta EV-0025');
  const { projection } = receiveAll(upTo('07:25').filter(({ id }) => id !== 'EV-0025'));
  const hours = (alerts: typeof projection.saturationAlerts) => alerts.map((a) => clock(a.at));
  expect(hours(projection.saturationAlerts)).toEqual(['07:22']);
  const result = engine.ingest(projection, delayed);
  expect(result.late).toBe(true);
  expect(hours(result.projection.saturationAlerts)).toEqual(['07:14']);
});
