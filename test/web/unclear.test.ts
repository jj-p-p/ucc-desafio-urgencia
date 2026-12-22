import { describe, expect, test } from 'vitest';
import type { Board, RecentEvent, UnresolvedRow } from '../../src/contract.ts';
import { unclearSteps } from '../../web/src/lib/unclear.ts';
import { board, recentEvent, unresolvedRow } from './sample.ts';

const { reloj, turno } = board();
const ENDED = { ...reloj, hora: reloj.fin };
const patient = 'PAC-301';

const steps = (part: Partial<UnresolvedRow>, from: Partial<Board> = {}) =>
  unclearSteps(unresolvedRow({ eventos: ['EV-1', 'EV-2'], ...part }), board(from));

const received = (event_id: string, part: Partial<RecentEvent['evento']>) =>
  recentEvent({
    event_id,
    evento: {
      event_id,
      paciente_id: patient,
      fecha_hora: '2026-12-16T06:40',
      ...part,
    } as RecentEvent['evento'],
  });

describe('the first button leads to what the cause needs', () => {
  test('an arrival that is missing is registered with the hour of the triage', () => {
    expect(steps({ causa: 'falta_llegada' })).toEqual([
      { text: 'Registrar su llegada de las 06:40', llegada: '2026-12-16T06:40' },
    ]);
  });

  test('if they came back, what is missing is the exit before it', () => {
    const known = [received('EV-1', { tipo: 'llegada' }), received('EV-2', { tipo: 'alta' })];
    const draft = { paciente_id: patient, hecho: 'alta' };
    expect(
      steps({ causa: 'falta_llegada', visita: 'v:1' }, { eventos_recientes: known }),
    ).toMatchObject([{ dialog: { tipo: 'hecho', draft } }]);
    // Out of the last events there are only the hours: the arrival came before the triage.
    const hours = { desde: '2026-12-16T06:30', hora_categoria: '2026-12-16T06:40' };
    expect(steps({ causa: 'falta_llegada', visita: 'v:1', ...hours })).toMatchObject([
      { dialog: { tipo: 'hecho', draft } },
    ]);
    expect(
      steps({ causa: 'falta_llegada', visita: 'v:1', ...hours, desde: hours.hora_categoria }),
    ).toMatchObject([{ llegada: hours.hora_categoria }]);
  });

  test('a missing exit is registered before the new arrival', () => {
    expect(steps({ causa: 'falta_cierre' })).toMatchObject([
      { dialog: { tipo: 'salida_anterior', paciente: patient, hora: '2026-12-16T06:40' } },
    ]);
  });

  test('somebody who got worse is moved; a triage of another system may be of another visit', () => {
    const move = { dialog: { tipo: 'pasar', paciente: patient } };
    expect(steps({ causa: 'triage_mas_urgente', origen: 'tablero' })).toMatchObject([move]);
    expect(steps({ causa: 'triage_mas_urgente', origen: 'sistema' })).toMatchObject([
      move,
      { dialog: { tipo: 'hecho', draft: { hecho: 'llegada', hora: '2026-12-16T06:40' } } },
    ]);
  });

  test('after the end, extending is what makes it valid; not in a live turn', () => {
    const late = { causa: 'fuera_de_ventana', desde: '2026-12-17T07:00' } as const;
    expect(steps(late)).toEqual([{ text: 'Extender 12 horas', extiende: true }]);
    expect(steps(late, { turno: { ...turno, datos: 'en_vivo' } })).toMatchObject([
      { dialog: { tipo: 'hecho' } },
    ]);
  });

  test('a fact before the turn is proposed with its hour only if it can be accepted', () => {
    const known = [received('EV-1', {}), received('EV-2', { tipo: 'inicio_atencion', box: 'B' })];
    const [possible] = steps(
      { causa: 'fuera_de_ventana', desde: '2026-12-16T05:00' },
      { eventos_recientes: known },
    );
    expect(possible).toMatchObject({
      dialog: { draft: { hecho: 'atencion', box: 'B', hora: '2026-12-16T05:00' } },
    });
    const [old] = steps({ causa: 'fuera_de_ventana', desde: '2026-12-14T05:00' });
    expect(old).toMatchObject({ dialog: { draft: { hecho: 'triage', categoria: 2 } } });
    expect(old).not.toMatchObject({ dialog: { draft: { hora: expect.anything() } } });
  });

  test('a repeated code is the same person, or needs another one', () => {
    expect(steps({ causa: 'codigo_repetido' })).toMatchObject([
      { text: 'Es la misma', aclara: ['EV-1', 'EV-2'] },
      { dialog: { tipo: 'otra_persona', paciente: patient } },
    ]);
  });

  test('an exit after annulling asks whether they were seen', () => {
    expect(steps({ causa: 'salida_tras_anular' })).toMatchObject([
      { dialog: { draft: { hecho: 'atencion' } } },
      { aclara: ['EV-1', 'EV-2'] },
    ]);
  });

  test('what was not registered can be, with its hour, or is cleared', () => {
    const known = [received('EV-1', { tipo: 'triage', categoria: 2 })];
    expect(steps({ causa: 'evento_no_registrado' }, { eventos_recientes: known })).toMatchObject([
      { dialog: { draft: { hecho: 'triage', categoria: 2, hora: '2026-12-16T06:40' } } },
      { aclara: ['EV-1', 'EV-2'] },
    ]);
  });
});

test('an ended turn offers nothing that happens now', () => {
  const causes: UnresolvedRow['causa'][] = [
    'falta_llegada',
    'falta_cierre',
    'triage_mas_urgente',
    'fuera_de_ventana',
    'triage_sin_vigencia',
    'codigo_repetido',
    'salida_tras_anular',
    'evento_no_registrado',
  ];
  for (const causa of causes) {
    const offered = steps({ causa }, { reloj: ENDED });
    expect(offered.length).toBeGreaterThan(0);
    for (const step of offered) {
      const type = 'dialog' in step ? step.dialog.tipo : 'aclara';
      expect(type).not.toBe('pasar');
      expect(type).not.toBe('triage');
    }
  }
});
