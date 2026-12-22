import { expect, test } from 'vitest';
import { engine } from '../../src/domain/engine.ts';
import type { Projection } from '../../src/domain/types.ts';
import { arrival, at, empty, receive, triage, WINDOW } from './helpers.ts';

const AFTER = '2026-12-17T07:00';
const extended = (projection: Projection) => engine.extendTo(projection, WINDOW.to + 720);
const stageOf = (projection: Projection, patientId: string) =>
  engine.currentEpisode(projection, patientId)?.stage ?? null;

test('lo recibido con una hora posterior al fin sigue rechazado; lo nuevo cabe', () => {
  const { projection } = receive(arrival('L', '07:00'), arrival('TARDE', AFTER, 'Q'));
  const longer = extended(projection);
  expect(longer.window).toEqual({ from: WINDOW.from, to: WINDOW.to + 720 });
  expect(longer.rejections).toEqual(projection.rejections);
  expect(engine.ingest(longer, arrival('TARDE', AFTER, 'Q'))).toMatchObject({
    outcome: 'duplicate',
    reason: 'outside_window',
  });

  const { projection: later, reason } = engine.ingest(longer, arrival('OTRO', AFTER, 'Q'));
  expect(reason).toBeNull();
  // Un atrasado rehace todo, y lo perdido no vuelve.
  const { projection: rebuilt } = engine.ingest(later, triage('T', '07:05', 2));
  expect(rebuilt.rejections).toEqual(new Map([['TARDE', 'outside_window']]));
  expect(stageOf(rebuilt, 'Q')).toBe('arrived');
  expect(engine.annul(rebuilt, 'OTRO').rejections.has('TARDE')).toBe(true);
  expect(stageOf(engine.annul(rebuilt, 'OTRO'), 'Q')).toBeNull();
});

test('lo perdido no cuenta como lo último recibido', () => {
  const { projection } = receive(arrival('L', '07:00'), arrival('TARDE', AFTER, 'Q'));
  const { late } = engine.ingest(extended(projection), triage('T', '08:00', 3));
  expect(late).toBe(false);
});

test('extender un turno sin nada recibido solo mueve el fin', () => {
  expect(extended(empty())).toEqual({
    ...empty(),
    window: { from: WINDOW.from, to: at(AFTER) + 660 },
  });
});
