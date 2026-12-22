import { expect, test } from 'vitest';
import type { Board, QueueRow } from '../../src/contract.ts';
import { pendingOf, triageCount, turnNoticesOf, waitingCount } from '../../web/src/lib/pending.ts';
import {
  assignment,
  board,
  boxes,
  careRow,
  queueRow,
  unresolvedRow,
  untriagedRow,
} from './sample.ts';

const HORA_TRIAGE = '2026-12-16T06:24';
const keys = (group: { avisos: { clave: string }[] }) => group.avisos.map(({ clave }) => clave);

function person(paciente_id: string, part: Partial<QueueRow> = {}) {
  return queueRow({ paciente_id, espera_min: 0, excedido_min: 0, ...part });
}

test('the empty board has every group, all empty', () => {
  const pending = pendingOf(board());
  expect(Object.keys(pending)).toHaveLength(14);
  for (const group of Object.values(pending))
    expect(group).toMatchObject({ personas: [], avisos: [] });
});

test('counts by triage category, not by the one that currently orders the queue', () => {
  const raised = person('PAC-3', { categoria_triage: 3, categoria_efectiva: 2, excedido_min: 80 });
  const pending = pendingOf(board({ cola: [person('PAC-2', { excedido_min: 1 }), raised] }));
  expect(pending.c1_y_c2.personas).toEqual(['PAC-2']);
  expect(pending.c2_excedida.personas).toEqual(['PAC-2']);
  expect(pending.excedidos.personas).toEqual(['PAC-2', 'PAC-3']);
});

test.each([
  [10, 0, []],
  [11, 1, [`c2:PAC-2:${HORA_TRIAGE}:1`]],
  [20, 10, [`c2:PAC-2:${HORA_TRIAGE}:1`]],
  [21, 11, [`c2:PAC-2:${HORA_TRIAGE}:1`, `c2:PAC-2:${HORA_TRIAGE}:2`]],
])('a C2 waiting %i minutes gives the keys %#', (espera_min, excedido_min, expected) => {
  const cola = [person('PAC-2', { espera_min, excedido_min })];
  expect(keys(pendingOf(board({ cola })).c2_excedida)).toEqual(expected);
});

test('a C1 warns from minute zero, also with a box', () => {
  const asignacion = assignment({ estado: 'asignado', box: 'BOX-4', clave: 'k' });
  const cola = [person('PAC-1', { categoria_triage: 1, asignacion })];
  const pending = pendingOf(board({ cola }));
  expect(keys(pending.c1_esperando)).toEqual([`c1:PAC-1:${HORA_TRIAGE}`]);
  expect(keys(pending.con_box)).toEqual(['box:k:BOX-4']);
});

test('annulling a step does not repeat the notice for the same wait', () => {
  const of = (visita: string) =>
    pendingOf(board({ cola: [person('PAC-1', { categoria_triage: 1, visita })] })).c1_esperando;
  expect(keys(of('EV-1:2'))).toEqual(keys(of('EV-1:0')));
});

test('whoever is unclear counts once, though they also await triage', () => {
  const pending = pendingOf(
    board({
      esperando_triage: [
        untriagedRow({ paciente_id: 'PAC-5' }),
        untriagedRow({ paciente_id: 'PAC-6' }),
      ],
      por_aclarar: [
        unresolvedRow({ paciente_id: 'PAC-5', causa: 'triage_sin_vigencia', categoria: 2 }),
        unresolvedRow({ paciente_id: 'PAC-7', categoria: 4 }),
        unresolvedRow({ paciente_id: 'PAC-8', categoria: null }),
      ],
    }),
  );
  expect(pending.sin_triage.personas).toEqual(['PAC-6']);
  expect(pending.por_aclarar_urgente.personas).toEqual(['PAC-5']);
  expect(pending.por_aclarar.personas).toEqual(['PAC-7', 'PAC-8']);
  expect(triageCount(pending)).toBe(4);
});

test('the unclear key names what is wrong, so another cause warns again', () => {
  const pending = pendingOf(
    board({ por_aclarar: [unresolvedRow({ eventos: ['EV-9', 'EV-10'] })] }),
  );
  expect(keys(pending.por_aclarar_urgente)).toEqual(['aclarar:PAC-301:falta_llegada:2:EV-9']);
});

test('pending of a box: C3 interrupts and C4 does not, but both count', () => {
  const waiting = (paciente_id: string, categoria_triage: 3 | 4) =>
    person(paciente_id, {
      categoria_triage,
      asignacion: assignment({
        clave: `k-${paciente_id}`,
        // A background round is running: for whoever watches, still pending.
        estado: 'solicitando',
        pendiente_desde: '2026-12-16T07:00',
      }),
    });
  const { pendiente_de_box } = pendingOf(
    board({ cola: [waiting('PAC-3', 3), waiting('PAC-4', 4), person('PAC-5')] }),
  );
  expect(pendiente_de_box.personas).toEqual(['PAC-3', 'PAC-4']);
  expect(keys(pendiente_de_box)).toEqual(['pendiente:k-PAC-3']);
});

test('tells apart boxes where somebody already is, and refused requests', () => {
  const holding = (paciente_id: string, box: string) =>
    person(paciente_id, {
      asignacion: assignment({ estado: 'asignado', box, clave: paciente_id }),
    });
  const refused = person('PAC-9', {
    asignacion: assignment({ estado: 'requiere_revision', clave: 'r' }),
  });
  const pending = pendingOf(
    board({
      cola: [holding('PAC-2', 'BOX-1'), holding('PAC-3', 'BOX-2'), refused],
      en_atencion: [careRow({ paciente_id: 'PAC-20', box: 'BOX-1' })],
      boxes: boxes({
        'BOX-1': { en_atencion: ['PAC-20'], asignado_a: ['PAC-2'] },
        'BOX-2': { asignado_a: ['PAC-3'] },
      }),
    }),
  );
  expect(pending.con_box.personas).toEqual(['PAC-2', 'PAC-3']);
  expect(pending.con_box_ocupado.personas).toEqual(['PAC-2']);
  expect(pending.en_atencion.personas).toEqual(['PAC-20']);
  expect(keys(pending.por_revisar)).toEqual(['revisar:r']);
});

test('a missing box step is read from the box, not from the row of whoever was registered', () => {
  const missing = { paciente_id: 'PAC-10', hora: '2026-12-16T07:00', evento: 'tablero-1' };
  const pending = pendingOf(
    board({
      cola: [person('PAC-10', { paso_por_registrar: null })],
      boxes: boxes({
        'BOX-4': { paso_por_registrar: missing },
        'BOX-6': { sin_uso: [{ paciente_id: 'PAC-10', clave: 'k' }] },
      }),
    }),
  );
  expect(pending.paso_por_registrar).toEqual({
    personas: ['PAC-10'],
    avisos: [{ clave: 'paso:tablero-1', paciente_id: 'PAC-10' }],
    boxes: ['BOX-4'],
  });
  expect(pending.box_sin_uso).toMatchObject({ personas: ['PAC-10'], boxes: ['BOX-6'] });
  // Somebody else is missing from the records, besides PAC-10.
  expect(triageCount(pending)).toBe(1);
});

test('counts once whoever an ended turn leaves behind', () => {
  const count = waitingCount(
    board({
      cola: [person('PAC-1')],
      esperando_triage: [untriagedRow({ paciente_id: 'PAC-2' })],
      por_aclarar: [
        unresolvedRow({ paciente_id: 'PAC-2' }),
        unresolvedRow({ paciente_id: 'PAC-1' }),
        unresolvedRow({ paciente_id: 'PAC-3' }),
      ],
    }),
  );
  expect(count).toBe(3);
});

type TurnPart = { reloj?: Partial<Board['reloj']>; turno?: Partial<Board['turno']> };
function notices({ reloj, turno }: TurnPart) {
  const base = board();
  return turnNoticesOf({
    ...base,
    reloj: { ...base.reloj, ...reloj },
    turno: { ...base.turno, ...turno },
  });
}

test.each([
  ['04:59', []],
  ['05:00', ['termina_pronto']],
  ['05:59', ['termina_pronto']],
  ['06:00', []],
])('at %s of a turn that ends at 06:00 the notices are %j', (time, expected) => {
  const reloj = { hora: `2026-12-17T${time}` };
  expect(notices({ reloj }).map(({ tipo }) => tipo)).toEqual(expected);
  expect(notices({ reloj, turno: { datos: 'en_vivo' } })).toEqual([]);
});

test('extending gives the ending notice a new key', () => {
  const [first] = notices({ reloj: { hora: '2026-12-17T05:30' } });
  const [second] = notices({ reloj: { hora: '2026-12-17T17:30', fin: '2026-12-17T18:00' } });
  expect(first?.clave).toBe('fin:2026-12-17T06:00');
  expect(second?.clave).toBe('fin:2026-12-17T18:00');
});

test('a jump of the clock is told for an hour', () => {
  const salto = { desde: '2026-12-16T03:10', hasta: '2026-12-16T07:00' };
  const at = (hora: string) => notices({ reloj: { hora, salto }, turno: { datos: 'en_vivo' } });
  expect(at('2026-12-16T08:00')).toEqual([
    { tipo: 'salto', clave: 'salto:2026-12-16T03:10:2026-12-16T07:00', ...salto },
  ]);
  expect(at('2026-12-16T08:01')).toEqual([]);
});

test('the record limit is read from its state and never from the number left', () => {
  const at = (estado: Board['turno']['registros']['estado'], quedan: number) =>
    notices({ turno: { registros: { estado, quedan } } });
  expect(at('con_lugar', 1)).toEqual([]);
  expect(at('por_llenarse', 1)).toEqual([{ tipo: 'por_llenarse', clave: null, quedan: 1 }]);
  expect(at('sin_llegadas', 1)).toEqual([{ tipo: 'sin_llegadas', clave: 'tope:sin_llegadas' }]);
  expect(at('lleno', 0)).toEqual([{ tipo: 'lleno', clave: 'tope:lleno' }]);
});
