import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { ClinicalEvent, Projection, Rules } from '../../src/domain/types.ts';
import {
  arrival,
  at,
  careStart,
  clock,
  discharge,
  hospitalization,
  project,
  triage,
  WINDOW,
} from './helpers.ts';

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

  test('cuenta a quien escaló aunque el límite no sea un minuto entero', () => {
    // El límite de C4 queda en 240,48 minutos: se supera a los 241, a las 12:01.
    const rules: Rules = { ...RULES, escalationFactor: 2.004 };
    const events = [
      arrival('L-Q', '07:00', 'Q'),
      triage('T-Q', '08:00', 4, 'Q'),
      ...inC3(4, '12:00'),
      arrival('X', '12:01', 'X'),
    ];
    const projection = engine.project(rules, WINDOW, events);
    expect(alerts(projection)).toEqual(['12:01 5']);
    expect(engine.queueAt(projection, at('12:01')).find((e) => e.patientId === 'Q')).toMatchObject({
      escalation: { crossedAt: at('12:01') },
    });
  });
});

describe('salir de la cola antes o después de escalar', () => {
  const inC4 = [arrival('L-Q', '07:00', 'Q'), triage('T-Q', '08:00', 4, 'Q')];
  const check = arrival('X', '12:05', 'X');

  test('quien salió antes de escalar a C3 no se suma al llegar esa hora', () => {
    const start = careStart('I-Q', '11:00', 'Q');
    expect(alerts(project(...inC4, start, ...inC3(4, '12:00'), check))).toEqual([]);
    expect(alerts(project(...inC4, start, ...inC3(5, '12:00'), check))).toEqual(['12:00 5']);
  });

  test('quien salió después de escalar deja de contar una sola vez', () => {
    const start = careStart('I-Q', '12:03', 'Q');
    const crowd = inC3(5, '12:00');
    expect(alerts(project(...inC4, ...crowd, start, arrival('X', '13:00', 'X')))).toEqual([
      '12:00 5',
      '13:00 5',
    ]);
  });

  test('quien salió antes de escalar desde C3 no se resta al llegar esa hora', () => {
    const leaves = [
      arrival('L-R', '07:00', 'R'),
      triage('T-R', '10:00', 3, 'R'),
      careStart('I-R', '10:30', 'R'),
    ];
    expect(alerts(project(...leaves, ...inC3(5, '12:01')))).toEqual(['12:01 5']);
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
    // Sin pausa ni umbral, cada evaluación deja una alerta: así se pueden contar.
    const rules: Rules = { ...RULES, saturation: { category: 3, threshold: 0, cooldown: 0 } };
    const events = [
      arrival('L1', '07:00'),
      triage('T1', '07:00', 1),
      careStart('I1', '07:00'),
      discharge('A1', '09:00'),
      arrival('L2', '09:00'),
      triage('T2', '09:00', 1),
      hospitalization('H', '09:00'),
    ];
    const checks = engine
      .project(rules, WINDOW, events)
      .saturationAlerts.map(({ at: minute }) => clock(minute));
    // A las 09:00: cuatro intentos, y L2 y T2 aceptados al reintentarse. H se rechaza dos veces.
    expect(checks).toEqual([...Array(3).fill('07:00'), ...Array(6).fill('09:00')]);
  });

  test('recibir un evento no vuelve a revisar a todos los que esperan', () => {
    // Revisarlos en cada evento detendría el servicio: 2.000 eventos y 1.000 personas en la cola.
    const people = Array.from({ length: 200 }, (_, index) => `P${index}`);
    let reviewed = 0;
    const rules: Rules = {
      ...RULES,
      get escalatingCategories() {
        reviewed += 1;
        return RULES.escalatingCategories;
      },
    };
    engine.project(rules, WINDOW, [
      ...people.map((patientId) => arrival(`L-${patientId}`, '08:00', patientId)),
      ...people.map((patientId) => triage(`T-${patientId}`, '08:00', 1, patientId)),
      ...people.map((patientId, minute) => ({
        ...careStart(`I-${patientId}`, '08:00', patientId),
        at: at('08:01') + minute,
      })),
    ]);
    // Una vez al entrar a la cola y otra al salir.
    expect(reviewed).toBe(2 * people.length);
  });

  test('después de cada evento, no al final del minuto', () => {
    const projection = project(...inC3(5, '08:00'), careStart('I', '08:00', 'P1'));
    expect(alerts(projection)).toEqual(['08:00 5']);
  });
});
