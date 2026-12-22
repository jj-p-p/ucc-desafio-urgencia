import { describe, expect, test } from 'vitest';
import { bandGroups, levelsByPatient, newAlertsText } from '../../web/src/lib/alerts.ts';
import { alert, board } from './sample.ts';

test('la banda junta por tipo solo los avisos de nivel 1 vigentes, sin reordenarlos', () => {
  const groups = bandGroups([
    alert({ alerta_id: '1', tipo: 'pendiente_de_box', nivel: 1, paciente_id: 'PAC-2' }),
    alert({ alerta_id: '2', tipo: 'sistema_camas_caido', nivel: 1, paciente_id: null }),
    alert({ alerta_id: '3', tipo: 'pendiente_de_box', nivel: 1, paciente_id: 'PAC-1' }),
    alert({ alerta_id: '4', tipo: 'pendiente_de_box', nivel: 1, vigente: false }),
    alert({ alerta_id: '5', tipo: 'saturacion', nivel: 2 }),
  ]);
  expect(groups.map(({ tipo, alertas }) => [tipo, alertas.map((item) => item.alerta_id)])).toEqual([
    ['pendiente_de_box', ['1', '3']],
    ['sistema_camas_caido', ['2']],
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
    expect(newAlertsText(board({ alertas: [known] }), board({ alertas: [fresh, known] }))).toBe(
      'Nueva.',
    );
  });

  test('calla con el primer tablero y al cambiar de turno', () => {
    const next = board({ alertas: [known] });
    const other = board();
    other.turno = { ...other.turno, turno_id: 'otro' };
    expect(newAlertsText(null, next)).toBe('');
    expect(newAlertsText(other, next)).toBe('');
  });

  test('omite lo informativo y lo que ya no está vigente', () => {
    const alertas = [
      alert({ alerta_id: 'n3', nivel: 3 }),
      alert({ alerta_id: 'resuelta', vigente: false }),
    ];
    expect(newAlertsText(board(), board({ alertas }))).toBe('');
  });

  test.each([
    [3, 'M1 M2 M3'],
    [4, 'M1 M2 M3 Y 1 aviso más.'],
    [5, 'M1 M2 M3 Y 2 avisos más.'],
  ])('con %i nuevas no lee una lista interminable', (count, expected) => {
    const alertas = Array.from({ length: count }, (_, index) =>
      alert({ alerta_id: `n${index}`, mensaje: `M${index + 1}` }),
    );
    expect(newAlertsText(board(), board({ alertas }))).toBe(expected);
  });
});
