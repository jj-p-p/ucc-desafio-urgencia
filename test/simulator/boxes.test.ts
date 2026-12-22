import { expect, test } from 'vitest';
import { boxRecord, occupantsOf } from '../../src/simulator/boxes.ts';

const entered = (patientId: string, box: string, afterPosition = 0) => ({
  patientId,
  box,
  afterPosition,
});
const left = (patientId: string, afterPosition = 0) => ({ patientId, box: null, afterPosition });
const given = (...boxes: [string, string][]) =>
  boxes.map(([patientId, box], index) => ({
    key: `clave-${index + 1}`,
    patientId,
    box,
    position: index + 1,
  }));

test('está en un box quien ingresó y no ha salido, en el último al que ingresó', () => {
  expect(
    occupantsOf([
      entered('P', 'BOX-1'),
      entered('Q', 'BOX-2'),
      left('P'),
      entered('R', 'BOX-2'),
      entered('P', 'BOX-3'),
      left('R'),
    ]),
  ).toEqual([
    { patientId: 'P', box: 'BOX-3' },
    { patientId: 'Q', box: 'BOX-2' },
  ]);
});

test('un ingreso y una salida a la misma hora no dejan a nadie adentro, en el orden en que lleguen', () => {
  expect(occupantsOf([left('P'), entered('P', 'BOX-1')])).toEqual([]);
});

test('una reserva espera a su dueño hasta que ingresa a cualquier box o sale', () => {
  const reservations = given(['P', 'BOX-1'], ['Q', 'BOX-2'], ['R', 'BOX-3']);
  expect(boxRecord(reservations, [])).toEqual({
    last: 'BOX-3',
    reserved: ['BOX-1', 'BOX-2', 'BOX-3'],
    occupied: [],
  });
  // P pasó al suyo; Q, a otro, y ya salió.
  const movements = [entered('P', 'BOX-1', 3), entered('Q', 'BOX-7', 3), left('Q', 3)];
  expect(boxRecord(reservations, movements)).toEqual({
    last: 'BOX-3',
    reserved: ['BOX-3'],
    occupied: ['BOX-1'],
  });
});

test('lo que ocurrió en una visita anterior no termina una reserva posterior', () => {
  const movements = [entered('P', 'BOX-5', 0), left('P', 0)];
  expect(boxRecord(given(['P', 'BOX-1']), movements).reserved).toEqual(['BOX-1']);
});

test('una reserva hecha cuando su dueño ya estaba adentro no espera a nadie', () => {
  expect(boxRecord(given(['P', 'BOX-1']), [entered('P', 'BOX-5', 0)]).reserved).toEqual([]);
});

test('sin nada entregado, no hay un último', () => {
  expect(boxRecord([], [])).toEqual({ last: null, reserved: [], occupied: [] });
});
