import { expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { healthOf } from '../../web/src/lib/health.ts';
import { pendingOf, triageCount, turnNoticesOf } from '../../web/src/lib/pending.ts';
import { filterRows } from '../../web/src/lib/queue.ts';
import { noticeKeys } from '../../web/src/lib/session.ts';
import { stripModel } from '../../web/src/lib/strip.ts';
import { officialTurn } from '../application/support.ts';

/** The counts of the screen over the boards that the service really publishes. */

const HOURS = Array.from({ length: 13 * 12 }, (_, index) => 6 * 60 + 5 * (index + 1));
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const stripOf = (shown: Board) => {
  const heard = { at: 0, hourSince: 0 };
  const running = { ...shown, reloj: { ...shown.reloj, estado: 'en_marcha' as const } };
  const { steps, phone } = stripModel({
    board: running,
    pending: pendingOf(running),
    notices: turnNoticesOf(running),
    health: healthOf(running, heard, 0),
    heardAt: 0,
    now: 0,
    seen: new Map(noticeKeys(running).map((key) => [key, null])),
    volvio: false,
    dismissed: new Set(),
  });
  return [...steps.map(({ pieces }) => pieces), phone.lines.flat()].map((pieces) =>
    pieces.map(({ text }) => text.strong + text.rest).join(' '),
  );
};

test('along the whole day every count is the length of its list, and nobody is missing', () => {
  const turn = officialTurn();
  let overdueMinutes = 0;
  for (const minutes of HOURS) {
    turn.advanceTo(clock(minutes));
    const shown = turn.board();
    const pending = pendingOf(shown);

    const inTriage = [pending.sin_triage, pending.por_aclarar_urgente, pending.por_aclarar];
    const listed = inTriage.flatMap(({ personas }) => personas);
    expect(new Set(listed).size).toBe(listed.length);
    expect(triageCount(pending)).toBe(listed.length + pending.paso_por_registrar.boxes.length);
    for (const { paciente_id } of shown.esperando_triage) expect(listed).toContain(paciente_id);
    expect(pending.en_atencion.personas).toHaveLength(shown.resumen.en_atencion);
    expect(pending.excedidos.personas).toHaveLength(shown.resumen.excedidos);

    const rows = (filter: Parameters<typeof filterRows>[1]) =>
      filterRows(shown.cola, filter, pending).map(({ paciente_id }) => paciente_id);
    expect(rows('excedidas')).toEqual(pending.excedidos.personas);
    expect(rows('c1_y_c2')).toEqual(pending.c1_y_c2.personas);
    for (const { categoria, esperando } of shown.resumen.por_triage) {
      expect(rows(categoria)).toHaveLength(esperando);
    }

    const overdue = shown.cola.filter((row) => row.categoria_triage === 2 && row.espera_min > 10);
    if (overdue.length > 0) {
      overdueMinutes += 1;
      for (const text of stripOf(shown)) {
        expect(text).not.toContain('Sin avisos urgentes');
        expect(text).toMatch(new RegExp(`atrasadas: ${overdue.length}\\b|, C2, `));
      }
    }
  }
  expect(overdueMinutes).toBeGreaterThan(50);
});

test('at 17:14 the overdue C2 are exactly those of triage', () => {
  const turn = officialTurn();
  turn.advanceTo('17:14');
  const shown = turn.board();
  const pending = pendingOf(shown);
  expect(pending.c1_y_c2.personas.length).toBeGreaterThan(0);
  expect(pending.c1_y_c2.personas).toEqual(
    shown.cola
      .filter(({ categoria_triage }) => categoria_triage <= 2)
      .map(({ paciente_id }) => paciente_id),
  );
  expect(shown.cola.some((row) => row.escalada && row.categoria_efectiva === 2)).toBe(true);
});

test('moving somebody and annulling it does not warn again about the same wait', () => {
  const turn = officialTurn();
  turn.advanceTo('12:00');
  const before = turn.board();
  const known = new Set(noticeKeys(before));
  const code = pendingOf(before).c2_excedida.personas[0] ?? '';
  expect(code).not.toBe('');
  // The only empty box at that hour: one in use is refused.
  turn.passTo('BOX-4', {}, code);
  const inside = turn.board();
  expect(pendingOf(inside).c2_excedida.personas).not.toContain(code);
  expect(noticeKeys(inside).filter((key) => !known.has(key))).toEqual([]);
});
