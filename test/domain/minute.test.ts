import { describe, expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import { settleMinute } from '../../src/domain/minute.ts';
import { RULES } from '../../src/domain/rules.ts';
import type { Category, ClinicalEvent, Rules } from '../../src/domain/types.ts';
import {
  arrival,
  careStart,
  discharge,
  hospitalization,
  project,
  triage,
  WINDOW,
} from './helpers.ts';

/** Visitas completas de una persona en un minuto, en orden canónico. */
const visits = (count: number, patientId: string): ClinicalEvent[] => {
  const each = (build: (id: string) => ClinicalEvent, step: string) =>
    Array.from({ length: count }, (_, n) => build(`${step}${String(n).padStart(3, '0')}`));
  return [
    ...each((id) => arrival(`${patientId}-${id}`, '09:00', patientId), 'L'),
    ...each((id) => triage(`${patientId}-${id}`, '09:00', 1, patientId), 'T'),
    ...each((id) => careStart(`${patientId}-${id}`, '09:00', patientId), 'I'),
    ...each((id) => discharge(`${patientId}-${id}`, '09:00', patientId), 'A'),
  ];
};

const rejected = (events: ClinicalEvent[]) => [...project(...events).rejections.keys()];

describe('muchas visitas en un minuto', () => {
  test('se vuelve a intentar solo lo de quien salió, y una vez', () => {
    // Quien vuelve obliga a dar una vuelta por visita.
    const others = Array.from({ length: 50 }, (_, n) => triage(`X${n}`, '09:00', 3, `X${n}`));
    const events = [...visits(100, 'P'), ...others];
    let open = 0;
    let attempts = 0;
    const refused = settleMinute(events, ({ patientId, kind }) => {
      attempts += 1;
      const step = ['arrival', 'triage', 'care_start', 'discharge'].indexOf(kind);
      if (patientId !== 'P' || step !== open) return false;
      open = (open + 1) % 4;
      return true;
    });
    expect(refused).toEqual(others);
    // Las 99 visitas que no valieron en la primera vuelta.
    expect(attempts).toBe(events.length + 99 * 4);
  });

  test('a quien avanzó sin salir no se le repite nada', () => {
    let attempts = 0;
    const refused = settleMinute([arrival('L1', '09:00'), arrival('L2', '09:00')], ({ id }) => {
      attempts += 1;
      return id === 'L1';
    });
    expect(refused.map(({ id }) => id)).toEqual(['L2']);
    expect(attempts).toBe(2);
  });

  test('en cada vuelta se respeta el orden canónico entre personas', () => {
    // En la tercera visita el triage de Q (T5) va antes que el de P (T6).
    const own = (patientId: string, ids: number[], last: Category) =>
      ids.flatMap((id, index) => [
        arrival(`L${id}`, '09:00', patientId),
        triage(`T${id}`, '09:00', index === 2 ? last : 1, patientId),
        careStart(`I${id}`, '09:00', patientId),
        discharge(`A${id}`, '09:00', patientId),
      ]);
    // Sin pausa ni umbral, cada evento aceptado deja anotado cuántas personas hay en C3.
    const rules: Rules = { ...RULES, saturation: { category: 3, threshold: 0, cooldown: 0 } };
    const { saturationAlerts } = engine.project(rules, WINDOW, [
      ...own('P', [1, 3, 6], 1),
      ...own('Q', [2, 4, 5], 3),
    ]);
    // Última vuelta: L5, L6, T5, T6, I5, I6, A5, A6.
    expect(saturationAlerts.slice(-8).map(({ waiting }) => waiting)).toEqual([
      0, 0, 1, 1, 0, 0, 0, 0,
    ]);
  });

  test('distingue el primer intento de los siguientes', () => {
    const [first, second] = [discharge('A', '09:00'), arrival('L', '09:00')];
    const attempts: Array<[string, boolean]> = [];
    let isOpen = true;
    settleMinute([second, first], (event, isRetry) => {
      attempts.push([event.id, isRetry]);
      if (isOpen === (event.kind === 'arrival')) return false;
      isOpen = !isOpen;
      return true;
    });
    expect(attempts).toEqual([
      ['L', false],
      ['A', false],
      ['L', true],
    ]);
  });

  test('todas valen, también las de dos personas a la vez', () => {
    const projection = project(...visits(12, 'P'), ...visits(7, 'Q'));
    expect(projection.rejections.size).toBe(0);
    expect(projection.episodes.get('P')).toHaveLength(12);
    expect(projection.episodes.get('Q')?.at(-1)).toMatchObject({ number: 7, stage: 'discharged' });
  });

  test('si falta un evento, valen las visitas anteriores y lo que sobra se rechaza en orden', () => {
    const events = visits(3, 'P').filter(({ id }) => id !== 'P-I002');
    expect(rejected(events)).toEqual(['P-A002']);
    // Sin la tercera llegada no se puede usar nada de la tercera visita.
    expect(rejected(visits(3, 'P').filter(({ id }) => id !== 'P-L002'))).toEqual([
      'P-T002',
      'P-I002',
      'P-A002',
    ]);
  });

  test('un alta y una hospitalización cierran cada una su visita, por identificador', () => {
    const events = visits(2, 'P').filter(({ id }) => id !== 'P-A000');
    const projection = project(...events, hospitalization('P-A000', '09:00', 'P'));
    expect(projection.rejections.size).toBe(0);
    expect(projection.episodes.get('P')?.map(({ stage }) => stage)).toEqual([
      'hospitalized',
      'discharged',
    ]);
  });
});
