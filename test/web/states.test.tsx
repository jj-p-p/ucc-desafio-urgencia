import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board, UnresolvedRow } from '../../src/contract.ts';
import { DemoBar } from '../../web/src/components/Demo.tsx';
import { Header } from '../../web/src/components/Header.tsx';
import { Strip } from '../../web/src/components/Strip.tsx';
import { AnyDialog } from '../../web/src/dialogs/Dialogs.tsx';
import type { Health } from '../../web/src/lib/health.ts';
import { spokenNews } from '../../web/src/lib/news.ts';
import { noticeKeys } from '../../web/src/lib/session.ts';
import type { Turn } from '../../web/src/turn.ts';
import { BoxesView } from '../../web/src/views/BoxesView.tsx';
import { HistoryView } from '../../web/src/views/HistoryView.tsx';
import { QueueView } from '../../web/src/views/QueueView.tsx';
import { StaffScreen } from '../../web/src/views/StaffScreen.tsx';
import { TriageView } from '../../web/src/views/TriageView.tsx';
import { elements, text } from './html.ts';
import {
  alert,
  assignment,
  board,
  boxes,
  careRow,
  queueRow,
  recentEvent,
  unresolvedRow,
  untriagedRow,
} from './sample.ts';
import { inTurn } from './turn.tsx';

/** What must hold on every screen whatever the turn is going through. */

const { reloj, turno, resumen, sistema_camas } = board();
const RUNNING = { ...reloj, estado: 'en_marcha', velocidad: 'real' } as const;
const CAUSES: UnresolvedRow['causa'][] = [
  'falta_llegada',
  'falta_cierre',
  'triage_mas_urgente',
  'fuera_de_ventana',
  'triage_sin_vigencia',
  'codigo_repetido',
  'salida_tras_anular',
  'evento_no_registrado',
];
const missing = { paciente_id: 'PAC-10', hora: '2026-12-16T07:00', evento: 'tablero-1' };
const holding = (box: string) => assignment({ estado: 'asignado', box, clave: `k-${box}` });
const pending = assignment({
  estado: 'pendiente_de_box',
  pendiente_desde: '2026-12-16T06:50',
  clave: 'p',
});

const FULL: Partial<Board> = {
  reloj: RUNNING,
  cola: [
    queueRow({
      paciente_id: 'PAC-10',
      categoria_triage: 1,
      categoria_efectiva: 1,
      paso_por_registrar: { box: 'BOX-2', hora: missing.hora, evento: missing.evento },
      asignacion: holding('BOX-1'),
    }),
    queueRow({ paciente_id: 'PAC-11', posicion: 2, categoria_triage: 1, categoria_efectiva: 1 }),
    queueRow({
      paciente_id: 'PAC-12',
      posicion: 3,
      categoria_triage: 3,
      escalada: true,
      motivo: 'escalada de C3 a C2: 130 min de espera',
      triage_corregido: { categoria_anterior: 4, hora: reloj.hora },
      asignacion: holding('BOX-3'),
      llamado: { box: 'BOX-3', llamado_en: reloj.hora, minutos: 3, vez: 1 },
    }),
    queueRow({ paciente_id: 'PAC-13', posicion: 4, asignacion: pending }),
    queueRow({
      paciente_id: 'PAC-14',
      posicion: 5,
      asignacion: assignment({ estado: 'requiere_revision', clave: 'r' }),
    }),
    queueRow({
      paciente_id: 'PAC-15',
      posicion: 6,
      categoria_triage: 5,
      categoria_efectiva: 5,
      excedido_min: 0,
      espera_min: 12,
      objetivo_min: 240,
    }),
  ],
  esperando_triage: [
    untriagedRow(),
    untriagedRow({ paciente_id: 'PAC-311', espera_min: 75, evento_anulable: 'e' }),
  ],
  por_aclarar: CAUSES.map((causa, index) =>
    unresolvedRow({
      paciente_id: `PAC-4${index}`,
      causa,
      categoria: index % 2 ? 4 : 2,
      mensaje: `PAC-4${index} no cuadra.`,
    }),
  ),
  en_atencion: [careRow({ evento_anulable: 'e' }), careRow({ paciente_id: 'PAC-20' })],
  boxes: boxes({
    'BOX-1': { en_atencion: ['PAC-203', 'PAC-20'], asignado_a: ['PAC-10'] },
    'BOX-2': { paso_por_registrar: missing },
    'BOX-3': { asignado_a: ['PAC-12', 'PAC-30'] },
    'BOX-6': { sin_uso: [{ paciente_id: 'PAC-90', clave: 'k' }] },
  }),
  resumen: {
    ...resumen,
    saturacion: { esperando_c3: 7, umbral: 5, sobre_umbral: true },
    por_triage: resumen.por_triage.map((row) => ({
      ...row,
      esperando: 2,
      excedidos: 1,
      mas_excedida: 'PAC-13',
      proxima_a_exceder: 'PAC-15',
    })),
  },
  alertas: [alert(), alert({ alerta_id: 'a2', vigente: false, tipo: 'saturacion' })],
  eventos_recientes: [
    recentEvent(),
    recentEvent({ resultado: 'rechazado', codigo_rechazo: 'sin_llegada', motivo: 'Falta.' }),
    recentEvent({ resultado: 'duplicado', conflicto: true, atrasado: true }),
  ],
};

const registers = (estado: Board['turno']['registros']['estado']) => ({
  ...FULL,
  turno: { ...turno, registros: { estado, quedan: 9 } },
});

const BOARDS: [string, Partial<Board>, Partial<Turn>?][] = [
  ['empty', { reloj: RUNNING }],
  ['not started', { reloj: { ...reloj, hora: reloj.inicio } }],
  ['everything at once', FULL],
  ['something held', FULL, { held: 3, refusal: 'No se pudo.', receipt: { text: 'Listo.' } }],
  ['beds down', { ...FULL, sistema_camas: { ...sistema_camas, estado: 'caido' } }],
  ['beds failing', { ...FULL, sistema_camas: { ...sistema_camas, estado: 'con_fallas' } }],
  ['beds back', { ...FULL, sistema_camas: { ...sistema_camas, desde: reloj.hora } }],
  ['ended', { ...FULL, reloj: { ...RUNNING, hora: reloj.fin } }],
  ['ended, nobody left', { reloj: { ...RUNNING, hora: reloj.fin } }],
  ['ends soon', { ...FULL, reloj: { ...RUNNING, fin: '2026-12-16T07:40' } }],
  [
    'day over',
    {
      ...FULL,
      reloj: { ...RUNNING, estado: 'en_pausa', aviso: 'fin_de_jornada', eventos_por_reproducir: 0 },
    },
  ],
  ['nobody moves', { ...FULL, reloj: { ...RUNNING, estado: 'en_pausa', aviso: 'sin_pasos' } }],
  [
    'jumped',
    {
      ...FULL,
      cola: [],
      por_aclarar: [],
      reloj: { ...RUNNING, salto: { desde: '2026-12-15T22:00', hasta: '2026-12-16T07:00' } },
    },
    { volvio: true },
  ],
  ['reconnected', { reloj: RUNNING }, { volvio: true }],
  ['live', { ...FULL, turno: { ...turno, datos: 'en_vivo' } }],
  [
    'simulated, a person decides',
    { ...FULL, turno: { ...turno, datos: 'simulada', decide: 'persona' } },
  ],
  ['it decides', { ...FULL, turno: { ...turno, datos: 'simulada', decide: 'simulacion' } }],
  ['almost full', registers('por_llenarse')],
  ['no more arrivals', registers('sin_llegadas')],
  ['full', registers('lleno')],
  ...(['sin_datos', 'no_avanza', 'en_pausa'] as Health[]).map(
    (health): [string, Partial<Board>, Partial<Turn>] => [health, FULL, { health }],
  ),
];

const SCREENS: [string, ReactElement][] = [
  [
    'frame',
    <>
      <Header key="h" current="cola" />
      <Strip key="s" />
    </>,
  ],
  ['demo', <DemoBar key="demo" />],
  ['cola', <QueueView key="cola" />],
  ['triage', <TriageView key="triage" />],
  ['boxes', <BoxesView key="boxes" />],
  ...(['relevo', 'avisos', 'recibido', 'cambios', 'metricas', 'corte'] as const).map(
    (section): [string, ReactElement] => [section, <HistoryView key={section} section={section} />],
  ),
  ['personal', <StaffScreen key="personal" />],
  ...['PAC-10', 'PAC-12', 'PAC-13', 'PAC-203', 'PAC-300', 'PAC-41', 'PAC-999'].flatMap((paciente) =>
    (
      ['persona', 'pasar', 'triage', 'categoria', 'corregir', 'salida', 'otra_persona'] as const
    ).map((tipo): [string, ReactElement] => [
      `${tipo} ${paciente}`,
      <AnyDialog key={tipo} request={{ tipo, paciente }} onLeave={() => {}} />,
    ]),
  ),
  ['mas', <AnyDialog key="mas" request={{ tipo: 'mas' }} onLeave={() => {}} />],
  ['turno', <AnyDialog key="turno" request={{ tipo: 'turno' }} onLeave={() => {}} />],
];

beforeEach(() => {
  vi.stubGlobal('location', new URL('http://localhost/'));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(BOARDS)('%s', (_, shown, part) => {
  test.each(SCREENS)('%s', (_name, element) => {
    const markup = inTurn(element, shown, part);
    const read = text(markup);
    // Nothing half written, and nobody is told that a box is free.
    expect(read).not.toMatch(/undefined|null|NaN|\[object|\{n\}|\{h\}/);
    expect(read).not.toMatch(/\b(libres?|disponibles?|lib[eé]ral[oa])\b/i);
    // One thing to do at a time.
    const buttons = elements(markup, 'button');
    expect(buttons.filter((button) => button.includes('button-primary')).length).toBeLessThan(2);
    // Every button has a name, and every row of a table its header.
    for (const button of buttons) {
      expect(text(button) + (button.match(/aria-label="[^"]+"/)?.[0] ?? '')).not.toBe('');
    }
    const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('what is new can be told', () => {
    const from = board(shown);
    expect(spokenNews(from, new Set(noticeKeys(from)))).not.toMatch(/undefined|null|NaN/);
  });
});
