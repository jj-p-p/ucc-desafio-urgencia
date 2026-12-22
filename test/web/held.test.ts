import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { heldBoard, heldChanges } from '../../web/src/lib/held.ts';
import { createHold, POINTER_MS, TOUCH_MS } from '../../web/src/lib/hold.ts';
import { board, boxes, careRow, queueRow, unresolvedRow, untriagedRow } from './sample.ts';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

const person = (paciente_id: string, posicion: number, espera_min = 5) =>
  queueRow({ paciente_id, posicion, espera_min, categoria_triage: 4, categoria_efectiva: 4 });

test('while somebody acts, order and members stay and the rest follows the turn', () => {
  const shown = board({ cola: [person('PAC-1', 1), person('PAC-2', 2)] });
  const raised = { ...person('PAC-2', 1, 9), categoria_efectiva: 3 as const, escalada: true };
  const latest = board({ version: 2, cola: [raised, person('PAC-9', 2), person('PAC-1', 3, 9)] });
  const held = heldBoard(shown, latest);
  expect(held.version).toBe(2);
  expect(held.cola).toEqual([person('PAC-1', 1, 9), person('PAC-2', 2, 9)]);
});

test('whoever left stays on the list with what was known', () => {
  const shown = board({ cola: [person('PAC-1', 1), person('PAC-2', 2)] });
  expect(heldBoard(shown, board({ cola: [person('PAC-2', 1)] })).cola).toEqual([
    person('PAC-1', 1),
    person('PAC-2', 2),
  ]);
});

test('counts who enters, leaves or changes place in each view, and not the minutes', () => {
  const triaged = (paciente_id: string, hora_triage: string) =>
    queueRow({ paciente_id, hora_triage });
  const shown = board({
    cola: [triaged('PAC-1', '2026-12-16T06:00'), triaged('PAC-2', '2026-12-16T06:10')],
    esperando_triage: [untriagedRow({ paciente_id: 'PAC-5' })],
    en_atencion: [careRow({ paciente_id: 'PAC-7', box: 'BOX-1' })],
  });
  const same = board({
    cola: shown.cola.map((row) => ({ ...row, espera_min: 90, posicion: row.posicion + 1 })),
    esperando_triage: [untriagedRow({ paciente_id: 'PAC-5', espera_min: 30 })],
    en_atencion: [careRow({ paciente_id: 'PAC-7', box: 'BOX-1', minutos: 80 })],
  });
  expect(heldChanges(shown, same)).toEqual({ cola: 0, triage: 0, boxes: 0 });
  const latest = board({
    cola: [
      { ...triaged('PAC-1', '2026-12-16T06:00'), categoria_efectiva: 1 },
      triaged('PAC-3', '2026-12-16T06:20'),
    ],
    esperando_triage: [untriagedRow({ paciente_id: 'PAC-5' })],
    por_aclarar: [unresolvedRow({ paciente_id: 'PAC-6' })],
    en_atencion: [careRow({ paciente_id: 'PAC-7', box: 'BOX-2' })],
    boxes: boxes({ 'BOX-3': { asignado_a: ['PAC-3'] } }),
  });
  expect(heldChanges(shown, latest)).toEqual({ cola: 3, triage: 1, boxes: 2 });
});

test('the pointer holds the list for a while after it last moved, or until it leaves', () => {
  const notify = vi.fn();
  const hold = createHold(notify);
  hold.pointer();
  vi.advanceTimersByTime(POINTER_MS - 1);
  expect(notify).toHaveBeenLastCalledWith(true);
  vi.advanceTimersByTime(1);
  expect(notify).toHaveBeenLastCalledWith(false);
  hold.pointer();
  hold.pointerOut();
  expect(notify).toHaveBeenLastCalledWith(false);
});

test('the keyboard inside a row or a dialog hold it without limit', () => {
  const notify = vi.fn();
  const hold = createHold(notify);
  hold.pin(true);
  hold.pointer();
  vi.advanceTimersByTime(600_000);
  expect(notify).toHaveBeenLastCalledWith(true);
  hold.pin(false);
  expect(notify).toHaveBeenLastCalledWith(false);
});

test('a finger holds it a little after lifting, though no pointer is over', () => {
  const notify = vi.fn();
  const hold = createHold(notify);
  hold.touch();
  hold.pointerOut();
  vi.advanceTimersByTime(TOUCH_MS - 1);
  expect(notify).toHaveBeenLastCalledWith(true);
  vi.advanceTimersByTime(1);
  expect(notify).toHaveBeenLastCalledWith(false);
});
