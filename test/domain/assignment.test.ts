import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { assignmentMachine } from '../../src/domain/assignment.ts';
import type { AssignmentSignal, AssignmentState } from '../../src/domain/types.ts';

const { start, next } = assignmentMachine;

/** Aplica señales seguidas; todas deben corresponder al estado. */
const after = (...signals: AssignmentSignal[]): AssignmentState =>
  signals.reduce<AssignmentState>((state, signal) => {
    const result = next(state, signal);
    if (!result) throw new Error(`${signal.type} no corresponde a ${state.status}`);
    return result;
  }, start());

const attempt = (number: 1 | 2 | 3): AssignmentSignal => ({
  type: 'attempt_started',
  attempt: number,
});
const confirmed: AssignmentSignal = { type: 'box_confirmed', box: 'BOX-1' };
const exhausted: AssignmentSignal = { type: 'round_exhausted', at: 100 };
const refused: AssignmentSignal = { type: 'refused' };
const recovered: AssignmentSignal = { type: 'recovered', at: 200 };
const roundStarted: AssignmentSignal = { type: 'round_started' };
const released: AssignmentSignal = { type: 'released_by_hand' };
const careIn = (box: string): AssignmentSignal => ({ type: 'care_started', box });
const checked = (box: string | null): AssignmentSignal => ({ type: 'reservation_checked', box });

const states: Record<AssignmentState['status'], AssignmentState> = {
  requesting: { status: 'requesting', attempt: 1, pendingSince: null },
  pending: { status: 'pending', since: 100 },
  assigned: { status: 'assigned', box: 'BOX-1' },
  needs_review: { status: 'needs_review' },
  superseded: { status: 'superseded', usedBox: 'BOX-9' },
  orphaned: { status: 'orphaned', box: 'BOX-1', usedBox: 'BOX-9' },
  closed: { status: 'closed', box: 'BOX-1' },
};

const signals = {
  round_started: roundStarted,
  attempt_started: attempt(2),
  box_confirmed: confirmed,
  round_exhausted: exhausted,
  refused,
  recovered,
  care_started: careIn('BOX-9'),
  reservation_checked: checked('BOX-1'),
  released_by_hand: released,
  care_annulled: { type: 'care_annulled', box: 'BOX-1', at: 300 },
} satisfies Record<AssignmentSignal['type'], AssignmentSignal>;

/** Solo las combinaciones con sentido; todas las demás deben devolver null. */
const allowed: Record<
  AssignmentState['status'],
  Partial<Record<AssignmentSignal['type'], unknown>>
> = {
  requesting: {
    attempt_started: { status: 'requesting', attempt: 2, pendingSince: null },
    box_confirmed: { status: 'assigned', box: 'BOX-1' },
    round_exhausted: { status: 'pending', since: 100 },
    refused: { status: 'needs_review' },
    recovered: { status: 'pending', since: 200 },
    care_started: { status: 'superseded', usedBox: 'BOX-9' },
  },
  pending: {
    round_started: { status: 'requesting', attempt: 0, pendingSince: 100 },
    care_started: { status: 'superseded', usedBox: 'BOX-9' },
  },
  assigned: { care_started: { status: 'orphaned', box: 'BOX-1', usedBox: 'BOX-9' } },
  needs_review: {
    round_started: { status: 'requesting', attempt: 0, pendingSince: null },
    care_started: { status: 'superseded', usedBox: 'BOX-9' },
  },
  superseded: {
    round_started: { status: 'requesting', attempt: 0, pendingSince: null },
    reservation_checked: { status: 'orphaned', box: 'BOX-1', usedBox: 'BOX-9' },
    care_annulled: { status: 'pending', since: 300 },
  },
  orphaned: {
    round_started: { status: 'requesting', attempt: 0, pendingSince: null },
    released_by_hand: { status: 'closed', box: 'BOX-1', usedBox: 'BOX-9' },
    care_annulled: { status: 'assigned', box: 'BOX-1' },
  },
  closed: {
    round_started: { status: 'requesting', attempt: 0, pendingSince: null },
    care_annulled: { status: 'assigned', box: 'BOX-1' },
  },
};

describe('cada señal en cada estado', () => {
  for (const [status, state] of Object.entries(states)) {
    for (const [type, signal] of Object.entries(signals)) {
      const expected =
        allowed[status as AssignmentState['status']][type as AssignmentSignal['type']] ?? null;
      test(`${status} + ${type}: ${expected ? 'cambia' : 'no corresponde'}`, () => {
        expect(next(state, signal)).toEqual(expected);
      });
    }
  }
});

describe('al anular el paso que cerró la solicitud', () => {
  const annulled = (box: string): AssignmentSignal => ({ type: 'care_annulled', box, at: 300 });

  test('sin box reservado vuelve a quedar pendiente', () => {
    expect(next({ status: 'closed', box: null }, annulled('BOX-9'))).toEqual({
      status: 'pending',
      since: 300,
    });
  });

  test('recupera su box aunque el paso lo escriba en minúsculas, y no el de otro paso', () => {
    expect(next(states.closed, annulled('box-1'))).toEqual({ status: 'assigned', box: 'BOX-1' });
    expect(next(states.closed, annulled('BOX-2'))).toBeNull();
  });

  test('un box ya revisado no vuelve, ni se puede pedir otro para esa espera', () => {
    const reviewed: AssignmentState = { status: 'closed', box: 'BOX-1', usedBox: 'BOX-1' };
    expect(next(reviewed, annulled('BOX-1'))).toBeNull();
    expect(next(reviewed, roundStarted)).toBeNull();
  });
});

test('empieza solicitando, antes del primer intento', () => {
  expect(start()).toEqual({ status: 'requesting', attempt: 0, pendingSince: null });
});

test('los intentos de una ronda van de 1 a 3, sin saltos ni repeticiones', () => {
  expect(after(attempt(1), attempt(2), attempt(3))).toMatchObject({ attempt: 3 });
  expect(next(start(), attempt(2))).toBeNull();
  expect(next(after(attempt(1)), attempt(1))).toBeNull();
  expect(next(after(attempt(1)), attempt(3))).toBeNull();
  expect(next(after(attempt(1), attempt(2)), attempt(1))).toBeNull();
});

describe('desde cuándo está pendiente', () => {
  const secondRound = [exhausted, roundStarted, attempt(1)] as const;

  test('otra ronda agotada conserva la primera hora', () => {
    expect(after(...secondRound)).toEqual({ status: 'requesting', attempt: 1, pendingSince: 100 });
    expect(after(...secondRound, { type: 'round_exhausted', at: 900 })).toEqual({
      status: 'pending',
      since: 100,
    });
  });

  test('un reinicio a mitad de una ronda también', () => {
    expect(after(...secondRound, { type: 'recovered', at: 900 })).toEqual({
      status: 'pending',
      since: 100,
    });
  });

  test('conserva también el minuto 0', () => {
    const atZero: AssignmentSignal = { type: 'round_exhausted', at: 0 };
    expect(after(atZero, roundStarted, exhausted)).toEqual({ status: 'pending', since: 0 });
  });
});

describe('al empezar la atención', () => {
  test('con el mismo box se cierra', () => {
    expect(next(states.assigned, careIn('BOX-1'))).toEqual({ status: 'closed', box: 'BOX-1' });
  });

  test('sin box confirmado, lo que diga la consulta decide si quedó uno sin uso', () => {
    expect(next(states.superseded, checked(null))).toEqual({ status: 'closed', box: null });
    expect(next(states.superseded, checked('BOX-9'))).toEqual({ status: 'closed', box: 'BOX-9' });
    expect(next(states.superseded, checked('BOX-1'))).toEqual({
      status: 'orphaned',
      box: 'BOX-1',
      usedBox: 'BOX-9',
    });
  });
});

test('un box confirmado distinto del usado siempre termina avisado o liberado', () => {
  const signal = fc.constantFrom(
    ...Object.values(signals),
    attempt(1),
    attempt(3),
    checked(null),
    checked('BOX-9'),
  );
  fc.assert(
    fc.property(fc.array(signal, { maxLength: 30 }), (sequence) => {
      let state = start();
      let reserved: string | null = null;
      let releasedByHand = false;
      for (const step of sequence) {
        const result = next(state, step);
        if (!result) continue;
        if (step.type === 'box_confirmed' || step.type === 'reservation_checked') {
          reserved = step.box;
        }
        if (step.type === 'released_by_hand') releasedByHand = true;
        state = result;
      }
      if (reserved !== null && reserved !== 'BOX-9' && state.status === 'closed') {
        expect(releasedByHand).toBe(true);
      }
    }),
  );
});
