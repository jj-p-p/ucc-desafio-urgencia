import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board } from '../../src/contract.ts';

import { Header, Tabs } from '../../web/src/components/Header.tsx';
import { Strip } from '../../web/src/components/Strip.tsx';
import { MoveDialog } from '../../web/src/dialogs/MoveDialog.tsx';
import { PersonDetail } from '../../web/src/dialogs/PersonDialog.tsx';

import { elements, text } from './html.ts';
import {
  assignment,
  board,
  boxes,
  careRow,
  patient,
  queueRow,
  unresolvedRow,
  untriagedRow,
} from './sample.ts';

import { inTurn } from './turn.tsx';

const { reloj } = board();
const RUNNING = { ...reloj, estado: 'en_marcha', velocidad: 'real' } as const;
const ENDED = { ...RUNNING, hora: reloj.fin };
const holding = (box: string) => assignment({ estado: 'asignado', box, clave: `k-${box}` });

/** A turn with somebody in every place. */
const BUSY: Partial<Board> = {
  reloj: RUNNING,
  cola: [
    queueRow({ paciente_id: 'PAC-1', asignacion: holding('BOX-3') }),
    queueRow({ paciente_id: 'PAC-2', posicion: 2 }),
    queueRow({
      paciente_id: 'PAC-3',
      posicion: 3,
      asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: reloj.hora }),
    }),
  ],
  esperando_triage: [untriagedRow()],
  por_aclarar: [unresolvedRow()],
  en_atencion: [careRow()],
  boxes: boxes({
    'BOX-1': { en_atencion: ['PAC-203'] },
    'BOX-3': { asignado_a: ['PAC-1'] },
    'BOX-6': { sin_uso: [{ paciente_id: 'PAC-90', clave: 'k' }] },
  }),
};

const buttons = (markup: string) => elements(markup, 'button');
const names = (markup: string) => buttons(markup).map(text);

beforeEach(() => {
  vi.stubGlobal('location', new URL('http://localhost/'));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('frame', () => {
  test('each tab counts who its view shows, and the current one is told', () => {
    const c1 = queueRow({ paciente_id: 'PAC-9', categoria_triage: 1 });
    const cola = [c1, ...(BUSY.cola ?? [])];
    const markup = inTurn(<Tabs current="boxes" className="" />, { ...BUSY, cola });
    expect(elements(markup, 'a').map(text)).toEqual([
      expect.stringMatching(/^Cola 1 C1 esperando$/),
      expect.stringMatching(/^Triage.*2/),
      expect.stringMatching(/^Boxes.*1/),
      expect.stringMatching(/^Historial/),
    ]);
    const current = elements(markup, 'a').filter((tab) => tab.includes('aria-current="page"'));
    expect(current.map(text).join()).toMatch(/^Boxes/);
  });

  test.each<[string, Partial<Board['reloj']>, string]>([
    ['paused', { estado: 'en_pausa' }, 'En pausa'],
    ['real time', { velocidad: 'real' }, 'Hora real'],
    ['played', { velocidad: 5 }, '5 min/s'],
    ['ended', { hora: reloj.fin }, 'Terminó'],
  ])('the clock says how it runs: %s', (_, part, expected) => {
    const markup = inTurn(<Header current="cola" />, { reloj: { ...RUNNING, ...part } });
    expect(text(markup)).toContain(expected);
  });

  test('extending is on the strip only once the turn ended', () => {
    expect(names(inTurn(<Strip />, { reloj: ENDED })).join()).toContain('Extender 12 horas');
    expect(names(inTurn(<Strip />, BUSY)).join()).not.toContain('Extender 12 horas');
  });
});

describe('boxes', () => {
  test('eight busy boxes still let somebody in, and say who is there', () => {
    const full = boxes(
      Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`BOX-${n}`, { en_atencion: [`PAC-5${n}`] }]),
      ),
    );
    const en_atencion = full.map(({ box, en_atencion: [code = ''] }) =>
      careRow({ paciente_id: code, box }),
    );
    const cola = [queueRow({ paciente_id: 'PAC-1', categoria_triage: 1 })];
    const shown = inTurn(<MoveDialog patient="PAC-1" />, {
      reloj: RUNNING,
      boxes: full,
      en_atencion,
      cola,
    });
    expect(text(shown)).toContain('PAC-51');
    expect(text(shown)).not.toMatch(/\blibres?\b/i);
    expect(elements(shown, 'button').map(text)).toContain('Elige un box');
  });
});

describe('panel of a person', () => {
  const panel = (part = {}, shown: Partial<Board> = {}) =>
    inTurn(<PersonDetail data={patient(part)} />, { reloj: RUNNING, ...shown });

  test('in the queue: place, wait and what can be done', () => {
    const shown = panel({}, { cola: [queueRow()] });
    expect(text(shown)).toContain('Lugar 1 de la cola');
    expect(names(shown)).toContain('Pedir box');
    expect(names(shown)).toContain('Cambiar categoría');
  });

  test('if the person is unclear, that goes first', () => {
    const shown = text(panel({}, { por_aclarar: [unresolvedRow({ paciente_id: 'PAC-204' })] }));
    expect(shown).toMatch(/^Por aclarar/);
  });

  test('the last visit goes first', () => {
    const [first] = patient().episodios;
    const episodios = [1, 2].map((episodio) => ({ ...first, episodio }));
    const shown = text(panel({ episodios }));
    expect(shown.indexOf('Visita 2')).toBeLessThan(shown.indexOf('Visita 1'));
  });

  test('only a box left unused can be marked as reviewed', () => {
    const [visit] = patient().episodios;
    const episodios = [{ ...visit, etapa: 'en_atencion', box: 'BOX-2' }];
    const of = (estado: 'box_sin_uso' | 'cerrada') =>
      names(panel({ episodios, asignaciones: [assignment({ estado, box: 'BOX-4' })] }));
    expect(of('box_sin_uso')).toContain('Marcar BOX-4 como revisado');
    expect(of('cerrada')).not.toContain('Marcar BOX-4 como revisado');
  });

  test('the history marks what a correction left without effect', () => {
    const entry = {
      hora: '2026-12-16T06:24',
      registrada_a_las: '2026-12-16T06:30',
      tipo: 'cambio_de_estado',
      paciente_id: 'PAC-204',
      corrige: null,
      origen: 'tablero',
    } as const;
    const historial = [
      { ...entry, secuencia: 1, detalle: 'Quedó en C3.' },
      { ...entry, secuencia: 2, detalle: 'Quedó en C2.', corrige: 1 },
    ];
    const lines = elements(panel({ historial }), 'li');
    expect(lines.map(text)).toEqual([
      expect.stringMatching(/Quedó en C2\..*Registrado a las 06:30.*En pantalla/),
      expect.stringMatching(/Quedó en C3\..*Sin efecto: se corrigió después/),
    ]);
  });
});
