import { describe, expect, test } from 'vitest';
import {
  announcementText,
  bandGroups,
  levelsByPatient,
} from '../../../web/src/previous/lib/alerts.ts';
import { alert, assignment, board, queueRow } from '../sample.ts';

test('la banda junta por tipo solo los avisos de nivel 1 vigentes, en el orden de la cola', () => {
  const pending = { tipo: 'pendiente_de_box', nivel: 1 } as const;
  const groups = bandGroups(
    [
      alert({ ...pending, alerta_id: 'fuera', paciente_id: 'PAC-9' }),
      alert({ ...pending, alerta_id: 'segunda', paciente_id: 'PAC-2' }),
      alert({ alerta_id: 'camas', tipo: 'sistema_camas_caido', nivel: 1, paciente_id: null }),
      alert({ ...pending, alerta_id: 'primera', paciente_id: 'PAC-1' }),
      alert({ ...pending, alerta_id: 'resuelta', vigente: false }),
      alert({ alerta_id: 'saturacion', tipo: 'saturacion', nivel: 2 }),
    ],
    [
      queueRow({ paciente_id: 'PAC-1', posicion: 1 }),
      queueRow({ paciente_id: 'PAC-2', posicion: 2 }),
    ],
  );
  expect(groups.map(({ tipo, alertas }) => [tipo, alertas.map((item) => item.alerta_id)])).toEqual([
    ['pendiente_de_box', ['primera', 'segunda', 'fuera']],
    ['sistema_camas_caido', ['camas']],
  ]);
});

test('cada persona queda con su aviso vigente más urgente', () => {
  const levels = levelsByPatient([
    alert({ paciente_id: 'PAC-1', nivel: 2 }),
    alert({ paciente_id: 'PAC-1', nivel: 1 }),
    alert({ paciente_id: 'PAC-1', nivel: 3 }),
    alert({ paciente_id: 'PAC-2', nivel: 1, vigente: false }),
    alert({ paciente_id: 'PAC-2', nivel: 3 }),
    alert({ paciente_id: null, nivel: 1 }),
  ]);
  expect([...levels]).toEqual([
    ['PAC-1', 1],
    ['PAC-2', 3],
  ]);
});

describe('anuncio para el lector de pantalla', () => {
  const known = alert({ alerta_id: 'vieja', mensaje: 'Vieja.' });

  test('dice solo las alertas que no estaban', () => {
    const fresh = alert({ alerta_id: 'nueva', mensaje: 'Nueva.' });
    expect(announcementText(board({ alertas: [known] }), board({ alertas: [fresh, known] }))).toBe(
      'Nueva.',
    );
  });

  test('dice una sola vez el box que se confirmó', () => {
    const queue = (part: Parameters<typeof assignment>[0]) =>
      board({ cola: [queueRow({ asignacion: assignment(part) })] });
    const pending = queue({ estado: 'pendiente_de_box' });
    const assigned = queue({ estado: 'asignado', box: 'BOX-3' });
    expect(announcementText(pending, assigned)).toBe('BOX-3 asignado a PAC-204.');
    expect(announcementText(assigned, assigned)).toBe('');
    expect(announcementText(board(), pending)).toBe('');
  });

  test('calla con el primer tablero y al cambiar de turno', () => {
    const next = board({ alertas: [known] });
    const other = board();
    other.turno = { ...other.turno, turno_id: 'otro' };
    expect(announcementText(null, next)).toBe('');
    expect(announcementText(other, next)).toBe('');
  });

  test('omite lo informativo y lo que ya no está vigente', () => {
    const alertas = [
      alert({ alerta_id: 'n3', nivel: 3 }),
      alert({ alerta_id: 'resuelta', vigente: false }),
    ];
    expect(announcementText(board(), board({ alertas }))).toBe('');
  });

  test.each([
    [3, 'M1 M2 M3'],
    [4, 'M1 M2 M3 Y 1 aviso más.'],
    [5, 'M1 M2 M3 Y 2 avisos más.'],
  ])('con %i nuevas no lee una lista interminable', (count, expected) => {
    const alertas = Array.from({ length: count }, (_, index) =>
      alert({ alerta_id: `n${index}`, mensaje: `M${index + 1}` }),
    );
    expect(announcementText(board(), board({ alertas }))).toBe(expected);
  });
});
