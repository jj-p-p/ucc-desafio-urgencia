import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { ClinicalEvent, Projection, Rules } from '../../src/domain/types.ts';
import { arrival, at, careStart, clock, discharge, project, triage, WINDOW } from './helpers.ts';

const alerts = (projection: Projection) =>
  projection.saturationAlerts.map(({ at: minute, waiting }) => `${clock(minute)} ${waiting}`);

/** Personas con triage C3 a la hora dada. */
const inC3 = (count: number, time: string): ClinicalEvent[] =>
  Array.from({ length: count }, (_, index) => `P${index + 1}`).flatMap((patientId) => [
    arrival(`L-${patientId}`, '07:00', patientId),
    triage(`T-${patientId}`, time, 3, patientId),
  ]);

test('con 4 personas en C3 no alerta y con 5 sí', () => {
  expect(alerts(project(...inC3(4, '08:00')))).toEqual([]);
  expect(alerts(project(...inC3(5, '08:00')))).toEqual(['08:00 5']);
});

test('otra alerta solo si pasaron 60 minutos o más desde la última', () => {
  const crowd = inC3(5, '08:00');
  expect(alerts(project(...crowd, arrival('X', '08:59', 'X')))).toEqual(['08:00 5']);
  expect(alerts(project(...crowd, arrival('X', '09:00', 'X')))).toEqual(['08:00 5', '09:00 5']);
});

describe('quién cuenta', () => {
  test('no cuentan las demás categorías ni quien espera triage o ya está en atención', () => {
    const crowd = [
      ...inC3(5, '08:00').filter(({ id }) => id !== 'T-P5'),
      arrival('L-Q', '07:00', 'Q'),
      triage('T-Q', '08:00', 2, 'Q'),
      careStart('I-P4', '08:01', 'P4'),
      triage('T-P5', '08:02', 3, 'P5'),
    ];
    expect(alerts(project(...crowd))).toEqual([]);
  });

  test('cuenta quien escaló a C3 y deja de contar quien escaló a C2', () => {
    const fromC4 = [arrival('L-Q', '07:00', 'Q'), triage('T-Q', '08:00', 4, 'Q')];
    const four = inC3(4, '12:00');
    // Q escala a las 12:01.
    expect(alerts(project(...fromC4, ...four, arrival('X', '12:00', 'X')))).toEqual([]);
    expect(alerts(project(...fromC4, ...four, arrival('X', '12:01', 'X')))).toEqual(['12:01 5']);

    const later = [arrival('L-R', '07:00', 'R'), triage('T-R', '10:01', 3, 'R')];
    expect(alerts(project(...inC3(4, '08:00'), ...later))).toEqual([]);
  });
});

describe('cuándo se evalúa', () => {
  const crossing = [
    ...inC3(4, '12:00'),
    arrival('L-Q', '07:00', 'Q'),
    triage('T-Q', '08:00', 4, 'Q'),
  ];

  test('al procesar un evento, no al pasar el tiempo ni al consultar', () => {
    const projection = project(...crossing);
    engine.queueAt(projection, at('13:00'));
    expect(engine.factsAt(projection, at('13:00')).some((f) => f.type === 'saturation')).toBe(
      false,
    );
    expect(alerts(engine.ingest(projection, arrival('X', '13:00', 'X')).projection)).toEqual([
      '13:00 5',
    ]);
  });

  test('un evento rechazado también cuenta como procesado; uno fuera de ventana, no', () => {
    expect(alerts(project(...crossing, careStart('X', '12:30', 'NADIE')))).toEqual(['12:30 5']);
    expect(alerts(project(...crossing, arrival('X', '2026-12-18T12:30', 'X')))).toEqual([]);
  });

  test('también al aceptar un evento que se había rechazado en su mismo minuto', () => {
    // Quien vuelve en el minuto de su alta es la quinta persona en C3, y su triage entra al final.
    const projection = project(
      ...inC3(4, '08:00'),
      arrival('L1', '07:00', 'VUELVE'),
      triage('T1', '07:05', 1, 'VUELVE'),
      careStart('I1', '07:10', 'VUELVE'),
      discharge('A1', '08:30', 'VUELVE'),
      arrival('L2', '08:30', 'VUELVE'),
      triage('T2', '08:30', 3, 'VUELVE'),
    );
    expect(alerts(projection)).toEqual(['08:30 5']);
  });

  test('una vez por evento y otra al aceptarse, no en cada reintento de su minuto', () => {
    // Muchas visitas seguidas en un minuto obligan a dar una vuelta por visita. Si cada vuelta
    // volviera a contar a todos los que esperan, un solo evento detendría el servicio.
    const people = Array.from({ length: 20 }, (_, index) => `P${index}`);
    const visits = Array.from({ length: 40 }, (_, index) => [
      arrival(`L${index}`, '09:00', 'VUELVE'),
      triage(`T${index}`, '09:00', 1, 'VUELVE'),
      careStart(`I${index}`, '09:00', 'VUELVE'),
      discharge(`A${index}`, '09:00', 'VUELVE'),
    ]).flat();
    const events = [
      ...people.flatMap((patientId) => [
        arrival(`L-${patientId}`, '08:00', patientId),
        triage(`T-${patientId}`, '08:00', 1, patientId),
      ]),
      ...visits,
    ];
    let reviewed = 0;
    const rules: Rules = {
      ...RULES,
      get escalatingCategories() {
        reviewed += 1;
        return RULES.escalatingCategories;
      },
    };
    const projection = engine.project(rules, WINDOW, events);
    expect(projection.rejections.size).toBe(0);
    expect(reviewed).toBeLessThanOrEqual(2 * events.length * (people.length + 1));
  });

  test('después de cada evento, no al final del minuto', () => {
    const projection = project(...inC3(5, '08:00'), careStart('I', '08:00', 'P1'));
    expect(alerts(projection)).toEqual(['08:00 5']);
  });
});
