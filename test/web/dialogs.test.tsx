import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { DemoBar } from '../../web/src/components/Demo.tsx';
import { DemoTools } from '../../web/src/components/DemoTools.tsx';
import { AnyDialog } from '../../web/src/dialogs/Dialogs.tsx';
import { createApi } from '../../web/src/lib/api.ts';
import type { DialogRequest } from '../../web/src/turn.ts';
import { WaitingRoom } from '../../web/src/views/WaitingRoom.tsx';
import { elements, html, text } from './html.ts';
import { assignment, board, boxes, careRow, queueRow, untriagedRow } from './sample.ts';
import { inTurn } from './turn.tsx';

const { reloj, turno } = board();
const RUNNING = { ...reloj, estado: 'en_marcha', velocidad: 'real' } as const;
const EVENT = 'tablero-1';

const TURN: Partial<Board> = {
  reloj: RUNNING,
  cola: [
    queueRow({
      paciente_id: 'PAC-1',
      evento_anulable: EVENT,
      categoria_triage: 3,
      asignacion: assignment({ estado: 'asignado', box: 'BOX-3' }),
    }),
    queueRow({ paciente_id: 'PAC-2' }),
  ],
  esperando_triage: [untriagedRow({ paciente_id: 'PAC-3', evento_anulable: EVENT })],
  en_atencion: [careRow({ paciente_id: 'PAC-4', box: 'BOX-1', evento_anulable: EVENT })],
  boxes: boxes({ 'BOX-1': { en_atencion: ['PAC-4'] }, 'BOX-3': { asignado_a: ['PAC-1'] } }),
};

const llamado = { box: 'BOX-3', llamado_en: reloj.hora, minutos: 4, vez: 2 };
const onePerson: DialogRequest[] = [
  { tipo: 'persona', paciente: 'PAC-1' },
  { tipo: 'pasar', paciente: 'PAC-1' },
  { tipo: 'triage', paciente: 'PAC-3' },
  { tipo: 'categoria', paciente: 'PAC-1' },
  { tipo: 'corregir', paciente: 'PAC-4' },
  { tipo: 'salida', paciente: 'PAC-4' },
  { tipo: 'salida_anterior', paciente: 'PAC-4', hora: '2026-12-16T06:50' },
  { tipo: 'anular_salida', paciente: 'PAC-4', box: 'BOX-1', evento: EVENT },
  { tipo: 'anular_llegada', paciente: 'PAC-3', evento: EVENT },
  { tipo: 'codigo', paciente: 'PAC-3' },
  { tipo: 'llamado', paciente: 'PAC-1', visita: 'v:0', llamado },
];
const others: DialogRequest[] = [
  { tipo: 'hecho', draft: { paciente_id: 'PAC-1', hecho: 'atencion', box: 'BOX-3' } },
  { tipo: 'hecho', draft: { paciente_id: 'PAC-3', hecho: 'triage', categoria: 2 } },
  { tipo: 'turno' },
  { tipo: 'nuevo_turno' },
  { tipo: 'mas' },
];

const show = (
  request: DialogRequest,
  shown: Partial<Board> = TURN,
  part: Parameters<typeof inTurn>[2] = {},
) => inTurn(<AnyDialog request={request} onLeave={() => {}} />, shown, part);

const names = (markup: string) => elements(markup, 'button').map(text);
const filled = (markup: string) =>
  elements(markup, 'button').filter((button) => /class="[^"]*\bprimary\b/.test(button));

beforeEach(() => {
  vi.stubGlobal('location', new URL('http://localhost/'));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test.each(onePerson)('$tipo: names the person and can be left', (request) => {
  const markup = show(request);
  const code = 'paciente' in request ? request.paciente : '';
  expect(text(markup)).toContain(code);
  expect(markup).toMatch(/aria-label="Cerrar|>Cerrar<|>Cancelar</);
  expect(elements(markup, 'h2')).toHaveLength(1);
});

test.each([...onePerson, ...others])('$tipo: at most one filled button', (request) => {
  expect(filled(show(request)).length).toBeLessThanOrEqual(1);
});

// Staying in the turn sends nothing.
const sending = [...onePerson, ...others].filter(({ tipo }) => tipo !== 'nuevo_turno');
test.each(sending)('$tipo: without connection nothing can be sent', (request) => {
  for (const button of filled(show(request, TURN, { health: 'sin_datos' }))) {
    expect(button).toContain('aria-disabled="true"');
  }
});

describe('moving somebody', () => {
  test('to the box the bed system gave, saying what ends', () => {
    const markup = show({ tipo: 'pasar', paciente: 'PAC-1' });
    expect(text(markup)).toContain('¿PAC-1 pasa a BOX-3?');
    expect(text(markup)).toContain('Sale de la cola y su espera termina a esta hora.');
    expect(filled(markup).map(text)).toEqual(['Pasar a BOX-3']);
  });

  test('without one, the box has to be chosen: none is proposed', () => {
    const markup = show({ tipo: 'pasar', paciente: 'PAC-2' });
    expect(text(markup)).toContain('¿A qué box pasa PAC-2?');
    expect(filled(markup)).toEqual([]);
    expect(names(markup)).toContain('Elige un box');
  });

  test('says who is in the box, and still lets them in', () => {
    const cola = [
      queueRow({
        paciente_id: 'PAC-1',
        asignacion: assignment({ estado: 'asignado', box: 'BOX-1' }),
      }),
    ];
    const shown = text(show({ tipo: 'pasar', paciente: 'PAC-1' }, { ...TURN, cola }));
    expect(shown).toContain('En BOX-1 figura PAC-4 en atención desde las 06:30.');
    expect(shown).not.toMatch(/\blibre/i);
  });

  test('if another screen moved the person first, there is nothing left to confirm', () => {
    const markup = show({ tipo: 'pasar', paciente: 'PAC-4' });
    expect(text(markup)).toContain('PAC-4 ya pasó a BOX-1 a las 06:30.');
    expect(names(markup).join()).not.toMatch(/Pasar a/);
  });
});

test('a discharge that comes later is told apart from one that already happened', () => {
  expect(text(show({ tipo: 'salida', paciente: 'PAC-4' }))).toContain(
    '¿Cómo termina la atención de PAC-4 en BOX-1?',
  );
  const earlier = show({ tipo: 'salida_anterior', paciente: 'PAC-4', hora: '2026-12-16T06:50' });
  expect(text(earlier)).toContain('¿PAC-4 ya salió de BOX-1?');
  expect(names(earlier)).toContain('No, sigue ahí');
});

test('the form of past facts says that its hour is the one it happened at', () => {
  const [first] = others;
  if (!first) throw new Error('Missing request');
  const markup = show(first);
  expect(text(markup)).toContain('Queda con la hora en que ocurrió, no con la de ahora.');
  expect(markup).toContain('value="1"');
  expect(markup).toContain('value="BOX-3"');
});

describe('this turn', () => {
  test('can be extended, unless it extends itself', () => {
    expect(names(show({ tipo: 'turno' }))).toContain('Extender 12 horas');
    const live = show({ tipo: 'turno' }, { ...TURN, turno: { ...turno, datos: 'en_vivo' } });
    expect(names(live)).not.toContain('Extender 12 horas');
    expect(text(live)).toContain('Se extiende solo');
  });

  test('opening another one says who stays behind', () => {
    expect(text(show({ tipo: 'nuevo_turno' }))).toContain('3 personas siguen en este turno');
  });

  test('«Más» always has the past facts, both wall screens and the theme', () => {
    const shown = text(show({ tipo: 'mas' }));
    for (const entry of [
      'Registrar con hora',
      'Abrir pantalla del personal',
      'Abrir pantalla de la sala de espera',
      'Este turno',
      'Tema: sistema',
    ]) {
      expect(shown).toContain(entry);
    }
  });
});

test('without a code for the wall, nothing about calls is offered', () => {
  const all = (codigo_llamados: string) =>
    [...onePerson, ...others]
      .filter(({ tipo }) => tipo === 'persona' || tipo === 'mas')
      .map((request) => text(show(request, { ...TURN, turno: { ...turno, codigo_llamados } })))
      .join(' ');
  const calls = /Llamar|Entregar código|sala de espera/;
  expect(all('llamados-1')).toMatch(calls);
  expect(all('')).not.toMatch(calls);
});

describe('demonstration', () => {
  test('the bar offers the opposite of what the clock does', () => {
    const playing = inTurn(<DemoBar />, { reloj: { ...RUNNING, velocidad: 5 } });
    expect(names(playing)).toContain('Pausar');
    expect(names(inTurn(<DemoBar />))).toContain('Reproducir');
  });

  test('has the outage, the event, the file and its seed', () => {
    const shown = text(inTurn(<DemoTools />, TURN));
    for (const tool of ['Simular una caída', 'Enviar un evento', 'Cargar un archivo de eventos']) {
      expect(shown).toContain(tool);
    }
    expect(shown).toContain('Semilla 7.');
  });
});

test('the waiting room asks to come closer to staff until it knows something', () => {
  const api = createApi(async () => Response.error());
  const shown = text(html(<WaitingRoom api={api} code="llamados-1" />));
  expect(shown).toContain('Se atiende por gravedad, no por llegada.');
  expect(shown).not.toMatch(/PAC-|C1|triage/);
});
