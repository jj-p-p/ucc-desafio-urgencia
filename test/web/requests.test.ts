import { expect, test } from 'vitest';
import type { AssignmentView, EpisodeView } from '../../src/contract.ts';
import { noticeText, requestText, visitOfRequest } from '../../web/src/lib/requests.ts';
import { alert, assignment, board, patient } from './sample.ts';

const [visit] = patient().episodios as [EpisodeView];
const moved = { ...visit, etapa: 'en_atencion', box: 'BOX-2' } as const;

test.each<[string, Partial<AssignmentView>, EpisodeView, boolean, string]>([
  ['asked', {}, visit, false, 'Se pidió box para PAC-204.'],
  [
    'assigned and still waiting',
    { estado: 'asignado', box: 'BOX-4' },
    visit,
    false,
    'Camas asignó BOX-4 a PAC-204. Por pasar.',
  ],
  [
    'used, whatever the case of the code',
    { estado: 'cerrada', box: 'box-2' },
    moved,
    false,
    'Solicitud de PAC-204 cerrada: pasó a box-2.',
  ],
  [
    'closed with another box',
    { estado: 'cerrada', box: 'BOX-4' },
    moved,
    false,
    'PAC-204 pasó a BOX-2.',
  ],
  ['in an ended turn', {}, visit, true, 'PAC-204 quedó sin box.'],
  [
    'refused',
    { estado: 'requiere_revision' },
    visit,
    false,
    'Camas rechazó la solicitud de PAC-204. Sigue en la cola: elige el box a mano.',
  ],
  [
    'refused, in an ended turn',
    { estado: 'requiere_revision' },
    visit,
    true,
    'PAC-204 quedó sin box.',
  ],
  [
    'moved without an answer',
    { estado: 'reemplazada' },
    moved,
    false,
    'PAC-204 pasó a BOX-2 sin box confirmado.',
  ],
  [
    'closed without a box',
    { estado: 'cerrada', box: null },
    visit,
    false,
    'Solicitud de PAC-204 cerrada: no quedó un box a su nombre.',
  ],
])('%s', (_, part, episode, ended, expected) => {
  expect(requestText(assignment(part), episode, ended)).toBe(expected);
});

test('pending says that it goes on by itself, also during another round', () => {
  const text = requestText(
    assignment({ estado: 'solicitando', pendiente_desde: '2026-12-16T07:00' }),
    visit,
    false,
  );
  expect(text).toContain('queda pendiente de box, mantiene su lugar');
});

test('a request belongs to the last visit that had started by then', () => {
  const first = { ...visit, episodio: 1, hora_llegada: '2026-12-16T06:00' };
  const second = { ...visit, episodio: 2, hora_llegada: '2026-12-16T09:00' };
  const at = (solicitada_en: string) =>
    visitOfRequest(assignment({ solicitada_en }), [first, second])?.episodio;
  expect(at('2026-12-16T08:59')).toBe(1);
  expect(at('2026-12-16T09:00')).toBe(2);
});

test('while the notice of the service stands, its words are shown', () => {
  const request = assignment({ estado: 'requiere_revision' });
  const notice = alert({ tipo: 'requiere_revision', mensaje: 'Camas rechazó a PAC-204.' });
  expect(noticeText(board({ alertas: [notice] }), request)).toBe(notice.mensaje);
  for (const other of [
    { ...notice, vigente: false },
    { ...notice, paciente_id: 'PAC-1' },
    { ...notice, tipo: 'pendiente_de_box' as const },
  ]) {
    expect(noticeText(board({ alertas: [other] }), request)).toBeNull();
  }
});
