import { readdirSync, readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Board, CareRow } from '../../src/contract.ts';
import { App } from '../../web/src/App.tsx';
import { ErrorBoundary } from '../../web/src/components/ErrorBoundary.tsx';
import { Header, Tabs } from '../../web/src/components/Header.tsx';
import { categoryDetail } from '../../web/src/components/WaitTimes.tsx';
import { MoveDialog } from '../../web/src/dialogs/MoveDialog.tsx';
import { PersonDetail } from '../../web/src/dialogs/PersonDialog.tsx';
import { createApi } from '../../web/src/lib/api.ts';
import type { Session, SessionState } from '../../web/src/lib/session.ts';
import { BoxesView } from '../../web/src/views/BoxesView.tsx';
import { HistoryView, MetricsTables } from '../../web/src/views/HistoryView.tsx';
import { QueueView } from '../../web/src/views/QueueView.tsx';
import { StaffScreen } from '../../web/src/views/StaffScreen.tsx';
import { StartScreen } from '../../web/src/views/StartScreen.tsx';
import { TriageView } from '../../web/src/views/TriageView.tsx';
import { elements, html, text } from './html.ts';
import {
  alert,
  assignment,
  board,
  boxes,
  careRow,
  metrics,
  patient,
  queueRow,
  unresolvedRow,
  untriagedRow,
} from './sample.ts';
import { memoryStorage } from './storage.ts';
import { inTurn } from './turn.tsx';

const nothing = () => {};
const { reloj, turno } = board();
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
  }),
};

const VIEWS: [string, ReactElement][] = [
  ['Cola', <QueueView key="cola" />],
  ['Triage', <TriageView key="triage" />],
  ['En atención', <BoxesView key="boxes" />],
  ['Relevo', <HistoryView key="relevo" section="relevo" />],
  ['Avisos', <HistoryView key="avisos" section="avisos" />],
  ['Personal', <StaffScreen key="personal" />],
];

const buttons = (markup: string) => elements(markup, 'button');
const names = (markup: string) => buttons(markup).map(text);

beforeEach(() => {
  vi.stubGlobal('location', new URL('http://localhost/'));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('application', () => {
  function app(state: SessionState) {
    const session: Session = {
      getState: () => state,
      subscribe: () => nothing,
      start: nothing,
      create: async () => {},
      accept: nothing,
      knows: nothing,
      settle: nothing,
      retry: nothing,
      lose: nothing,
    };
    const api = createApi(async () => Response.error());
    return html(
      <App api={api} session={session} storage={memoryStorage()} tab={memoryStorage()} />,
    );
  }

  test('until there is a board, it shows neither zeros nor that all is well', () => {
    for (const state of [
      { fase: 'cargando' },
      { fase: 'fallida', mensaje: 'No hay conexión.' },
    ] as const) {
      expect(text(app(state))).not.toMatch(/\d|Sin avisos urgentes/);
    }
    expect(text(app({ fase: 'cargando' }))).toContain('Cargando el turno');
    const failed = text(app({ fase: 'fallida', mensaje: 'No hay conexión.' }));
    expect(failed).toContain('No se pudo abrir el turno. Se sigue intentando.');
    expect(failed).toContain('Reintentar');
  });

  test('the first thing to reach jumps to the content, and news are told politely', () => {
    const heard = { at: Date.now(), hourSince: Date.now() };
    const state = {
      fase: 'lista',
      board: board(BUSY),
      heard,
      seen: new Map(),
      volvio: false,
      anuncio: 'Algo nuevo.',
    } as const;
    const markup = app(state);
    const [skip] = elements(markup, 'a');
    const target = skip?.match(/href="#([\w-]+)"/)?.[1];
    expect(text(skip ?? '')).toBe('Ir a la cola');
    expect(markup).toContain(`id="${target}"`);
    expect(markup).toMatch(/aria-live="polite">Algo nuevo\./);
    expect(elements(markup, 'h1')).toHaveLength(1);
  });
});

describe('start', () => {
  const start = (props: Partial<Parameters<typeof StartScreen>[0]> = {}) =>
    html(
      <StartScreen
        expired={false}
        arrived={false}
        onCreate={async () => {}}
        onBack={undefined}
        {...props}
      />,
    );

  test('offers its three ways and says that the data is made up', () => {
    const shown = text(start());
    expect(shown).toContain('Ver la jornada de ejemplo');
    expect(shown).toContain('Probar un turno simulado');
    expect(shown).toContain('Abrir un turno sin datos');
    expect(shown).toContain('Prototipo con datos ficticios');
    expect(shown).not.toContain('Volver al turno abierto');
    expect(elements(start(), 'h2').map(text)).toEqual([
      'Jornada de ejemplo',
      'Turno simulado',
      'Turno sin datos',
      'Qué vas a ver',
    ]);
  });

  test('says when the turn is gone, and lets go back to one that is open', () => {
    expect(text(start({ expired: true }))).toContain('No encontramos el turno');
    expect(text(start({ onBack: nothing }))).toContain('Volver al turno abierto');
  });
});

describe('frame', () => {
  test('a tab counts who waits for something in it, and the current one is told', () => {
    const c1 = queueRow({ paciente_id: 'PAC-9', categoria_triage: 1 });
    const cola = [c1, ...(BUSY.cola ?? [])];
    const markup = inTurn(<Tabs current="boxes" className="" />, { ...BUSY, cola });
    expect(elements(markup, 'a').map(text)).toEqual([
      expect.stringMatching(/^Cola 1 C1 esperando$/),
      expect.stringMatching(/^Triage.*2/),
      'En atención',
      expect.stringMatching(/^Historial/),
    ]);
    const current = elements(markup, 'a').filter((tab) => tab.includes('aria-current="page"'));
    expect(current.map(text).join()).toMatch(/^En atención/);
  });

  test.each<[string, Partial<Board['reloj']>, string]>([
    ['paused', { estado: 'en_pausa' }, 'En pausa'],
    ['real time', { velocidad: 'real' }, 'Hora real'],
    ['played', { velocidad: 5 }, '5 min por segundo'],
    ['ended', { hora: reloj.fin }, 'Terminó'],
  ])('the clock says how it runs: %s', (_, part, expected) => {
    const markup = inTurn(<Header current="cola" />, { reloj: { ...RUNNING, ...part } });
    expect(text(markup)).toContain(expected);
  });

  test('says in the header only what cannot wait, and who it is about', () => {
    const urgent = (part: Partial<Board>) =>
      text(inTurn(<Header current="cola" />, part).match(/class="urgent".*?<\/div>/s)?.[0] ?? '');
    expect(urgent({ reloj: RUNNING })).toBe('');
    expect(urgent({ ...BUSY, por_aclarar: [] })).toMatch(/PAC-3 pendiente de box.*\+1/);
    const c1 = queueRow({ paciente_id: 'PAC-9', categoria_triage: 1 });
    expect(urgent({ ...BUSY, cola: [c1] })).toContain('C1: PAC-9');
    // Also in pause: the person waits the same.
    expect(urgent({ cola: [c1] })).toContain('C1: PAC-9');
    const { sistema_camas } = board();
    const down = { ...sistema_camas, estado: 'caido' } as const;
    expect(urgent({ reloj: RUNNING, sistema_camas: down })).toContain('Camas no responde');
    expect(urgent({ ...BUSY, cola: [c1], sistema_camas: down })).toMatch(/PAC-9.*\+2/);
  });
});

describe('queue', () => {
  test('keeps the order of the service, even if it looks wrong', () => {
    const cola = ['PAC-9', 'PAC-1', 'PAC-5'].map((paciente_id, index) =>
      queueRow({ paciente_id, posicion: index + 1, espera_min: index * 7 }),
    );
    const [body = ''] = elements(inTurn(<QueueView />, { reloj: RUNNING, cola }), 'table');
    const rows = [...body.matchAll(/data-row="([^"]+)"/g)].map(([, code]) => code);
    expect(rows).toEqual(['PAC-9', 'PAC-1', 'PAC-5']);
  });

  test('whoever moved up by waiting says it in the row, next to the triage they keep', () => {
    const up = queueRow({
      paciente_id: 'PAC-4',
      categoria_triage: 3,
      categoria_efectiva: 2,
      escalada: true,
    });
    const shown = inTurn(<QueueView />, { cola: [up, queueRow({ paciente_id: 'PAC-5' })] });
    expect(text(shown)).toContain('sube a C2 por espera');
    expect(shown.split('class="raised"')).toHaveLength(2);
  });

  test('is a table: every row has its header, and every button says for whom it is', () => {
    const [table = ''] = elements(inTurn(<QueueView />, BUSY), 'table');
    expect(table.match(/scope="col"/g)?.length).toBe(4);
    expect(table.match(/scope="row"/g)).toHaveLength(3);
    for (const button of buttons(table)) {
      expect(`${text(button)} ${button.match(/aria-label="([^"]*)"/)?.[1] ?? ''}`).toMatch(
        /PAC-\d/,
      );
    }
  });

  test('tells the wait and the excess of whoever is over the goal, in words', () => {
    const [table = ''] = elements(inTurn(<QueueView />, BUSY), 'table');
    expect(text(table)).toMatch(/Espera Atraso .*41 min \+31 min/);
  });

  test('says who is next, and only their button asks with the full colour', () => {
    const cola = ['PAC-1', 'PAC-2', 'PAC-3'].map((paciente_id, index) =>
      queueRow({ paciente_id, posicion: index + 1 }),
    );
    const markup = inTurn(<QueueView />, { reloj: RUNNING, cola });
    expect(text(markup).match(/PAC-\d (Triage )?C\d Sigue/g)).toHaveLength(1);
    const full = buttons(markup).filter((button) => /class="button button-primary"/.test(button));
    expect(full).toHaveLength(1);
    expect(full[0]).toContain('Pedir box, PAC-1');
  });

  test('one button for each person', () => {
    const [table = ''] = elements(inTurn(<QueueView />, BUSY), 'table');
    const steps = buttons(table).filter((button) => button.includes('data-step'));
    expect(steps.map(text)).toEqual(['Pasar a BOX-3', 'Pedir box', 'Elegir box']);
  });

  test('beside it, the eight boxes: who is in each one, or that it is empty', () => {
    const shown = text(inTurn(<QueueView />, BUSY).match(/<ul class="tiles".*?<\/ul>/s)?.[0] ?? '');
    expect(shown).toMatch(/BOX-1 PAC-203 .*Alta BOX-2 Vacío BOX-3 Vacío Espera a PAC-1 BOX-4/);
  });

  test('with two in a box, the last one uses it and the other has no exit registered', () => {
    const later = (code: string, desde: string) => careRow({ paciente_id: code, desde });
    const two = [careRow(), later('PAC-20', '2026-12-16T06:50')];
    const read = (en_atencion: Board['en_atencion'], view = <QueueView />) =>
      text(inTurn(view, { ...BUSY, en_atencion }));
    expect(read(two)).toMatch(/BOX-1 PAC-20 .*35 min Falta la salida de PAC-203 Alta BOX-2/);
    const three = [...two, later('PAC-21', '2026-12-16T07:00')];
    expect(read(three)).toMatch(/BOX-1 PAC-21 .*35 min Faltan 2 salidas anteriores Alta BOX-2/);
    const boxesView = read(two, <BoxesView />);
    expect(boxesView).toMatch(/BOX-1 Falta 1 salida PAC-20 .*35 min Alta PAC-203 .*¿Ya salió\?/);
  });

  test('says that the beds do not answer, and what to do about it', () => {
    const down = { ...board().sistema_camas, estado: 'caido' } as const;
    const shown = inTurn(<QueueView />, { ...BUSY, sistema_camas: down });
    expect(text(shown)).toContain('El sistema de camas no responde. Elige el box tú.');
    expect(names(shown)).not.toContain('Pedir box');
  });

  test('empty, it says that only if the board is up to date', () => {
    const claims = /Nadie en la cola\.|Nadie en la cola /;
    expect(text(inTurn(<QueueView />, { reloj: RUNNING }))).toMatch(claims);
    const stale = text(inTurn(<QueueView />, { reloj: RUNNING }, { health: 'sin_datos' }));
    expect(stale).toContain('Datos de las 07:05. Sin conexión.');
    expect(stale).not.toMatch(/Nadie en la cola\.(?! Datos)/);
  });
});

/** Phrases that claim something is fine now. */
const CLAIMS = [
  'Sin avisos urgentes',
  'Nadie espera triage.',
  'Nada por aclarar.',
  'Nada pendiente.',
  'No hay avisos vigentes.',
  'Nadie en la cola.',
];

describe.each(VIEWS)('%s', (_, view) => {
  // A pause is said once, next to the clock: its data is not wrong.
  test.each(['sin_datos', 'no_avanza'] as const)(
    'with the board %s, no claim goes without the hour of its data',
    (health) => {
      const shown = text(
        inTurn(view, { reloj: { ...RUNNING, hora: '2026-12-16T09:41' } }, { health }),
      );
      for (const claim of CLAIMS) {
        const at = shown.indexOf(claim);
        if (at >= 0) expect(shown.slice(at)).toMatch(new RegExp(`^${claim} Datos de las 09:41`));
      }
    },
  );

  test('an ended turn has no button for what happens now', () => {
    const shown = names(inTurn(view, { ...BUSY, reloj: ENDED })).join('|');
    expect(shown).not.toMatch(
      /Pasar|Pedir box|Reintentar|Llamar|Alta|Registrar (triage|llegada|salida)\b/,
    );
  });

  test('without connection, no order can be sent', () => {
    const markup = inTurn(view, BUSY, { health: 'sin_datos' });
    const orders = buttons(markup).filter((button) =>
      /^(Pasar|Pedir box|Reintentar|Registrar|Llamar|Marcar|Alta|Elegir box)/.test(text(button)),
    );
    for (const button of orders) expect(button).toContain('aria-disabled="true"');
  });
});

describe('triage', () => {
  test('whoever is urgent and unclear goes first, with what to do', () => {
    const other = unresolvedRow({
      paciente_id: 'PAC-302',
      categoria: 4,
      mensaje: 'PAC-302 tiene un triage C4 sin su llegada.',
    });
    const por_aclarar = [other, unresolvedRow()];
    const shown = text(inTurn(<TriageView />, { ...BUSY, por_aclarar }));
    expect(shown.indexOf('PAC-301')).toBeLessThan(shown.indexOf('PAC-302'));
    expect(shown).toContain('PAC-301 tiene un triage C2 sin su llegada.');
    expect(shown).toContain('Registrar su llegada de las 06:40');
  });

  test('a turn that takes no more arrivals does not offer them', () => {
    const full = { ...turno, registros: { estado: 'sin_llegadas', quedan: 0 } } as const;
    const markup = inTurn(<TriageView />, { ...BUSY, turno: full });
    expect(text(markup)).toContain('Este turno ya no puede guardar más llegadas.');
    expect(names(markup)).not.toContain('Registrar llegada');
    expect(names(markup).join('|')).toContain('Registrar triage');
  });
});

describe('in care', () => {
  test('shows the eight, and none of them is ever called free', () => {
    const shown = text(inTurn(<BoxesView />, BUSY));
    for (let number = 1; number <= 8; number += 1) expect(shown).toContain(`BOX-${number}`);
    expect(shown).toContain('BOX-2 Vacío');
    expect(shown).not.toMatch(/\blibres?\b|disponibles?\b/i);
  });

  test('eight busy boxes still let somebody in, and say who is there', () => {
    const full = boxes(
      Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`BOX-${n}`, { en_atencion: [`PAC-5${n}`] }]),
      ),
    );
    const en_atencion = full.map(({ box, en_atencion: [code = ''] }) =>
      careRow({ paciente_id: code, box }),
    );
    const cola = [
      queueRow({ paciente_id: 'PAC-1', categoria_triage: 1, asignacion: holding('BOX-1') }),
    ];
    const shown = inTurn(<MoveDialog patient="PAC-1" />, {
      reloj: RUNNING,
      boxes: full,
      en_atencion,
      cola,
    });
    expect(text(shown)).toContain('PAC-51');
    expect(text(shown)).not.toMatch(/\blibres?\b/i);
    // A C1 with no empty box: whoever is there leaves first, or both stay.
    expect(elements(shown, 'button').map(text)).toEqual(
      expect.arrayContaining(['PAC-51 ya salió: pasar a PAC-1', 'Compartir BOX-1 con PAC-51']),
    );
  });
});

test('once ended, a fact with its hour is offered once: in the card, or in the panel of each person', () => {
  const ended = { ...BUSY, reloj: ENDED };
  const inCard = (view: ReactElement) => {
    const card = inTurn(view, ended).match(/class="now ended.*?<\/section>/s)?.[0] ?? '';
    return names(card).length;
  };
  expect(inCard(<QueueView />)).toBe(3);
  expect(inCard(<BoxesView />)).toBe(2);
});

describe('history', () => {
  test('counts the standing notices and tells apart the ones that are over', () => {
    const alertas = [
      alert({ alerta_id: 'a', mensaje: 'PAC-1 superó su objetivo.' }),
      alert({ alerta_id: 'b', mensaje: 'PAC-2 superó su objetivo.', vigente: false }),
    ];
    const shown = text(inTurn(<HistoryView section="avisos" />, { reloj: RUNNING, alertas }));
    expect(shown).toContain('1 vigente');
    expect(shown).toContain('PAC-1 superó su objetivo.');
  });

  test('without anybody seen, a median is not a misleading zero', () => {
    const shown = text(html(<MetricsTables metrics={metrics()} />));
    expect(shown).toContain('Sin datos');
    expect(shown).toContain('42 min');
    expect(shown).toContain('97 min');
  });
});

test('if another screen moved them first, there is nothing to confirm', () => {
  const dialog = (shown: Partial<Board>) =>
    inTurn(<MoveDialog patient="PAC-1" />, { reloj: RUNNING, ...shown });
  const moved = [careRow({ paciente_id: 'PAC-1', box: 'BOX-4', desde: '2026-12-16T10:15' })];
  expect(text(dialog({ en_atencion: moved }))).toContain('PAC-1 ya pasó a BOX-4 a las 10:15.');
  expect(text(dialog({}))).toContain('los datos de PAC-1 cambiaron');
  for (const shown of [dialog({ en_atencion: moved }), dialog({})]) {
    expect(elements(shown, 'button').map(text)).toEqual(['Cerrar']);
  }
});

test('a screen that breaks says so and offers to load again', () => {
  const broken = new ErrorBoundary({ children: 'Cola' });
  expect(broken.render()).toBe('Cola');
  broken.state = ErrorBoundary.getDerivedStateFromError();
  const shown = html(<main>{broken.render()}</main>);
  expect(text(shown)).toContain('Lo que registraste está guardado');
  expect(elements(shown, 'button')).toHaveLength(1);
});

test('a category says what it asks for and who is about to be late', () => {
  const group = board().resumen.por_triage[2];
  if (!group) throw new Error('No C3');
  const shown = board({ cola: [queueRow({ espera_min: 48, objetivo_min: 60 })] });
  expect(categoryDetail(shown, group)).toBe('Objetivo: 60 min.');
  expect(categoryDetail(shown, { ...group, proxima_a_exceder: 'PAC-204' })).toMatch(
    /^Objetivo: 60 min\. La próxima: PAC-204, .*12 min\.$/,
  );
});

describe('panel of a person', () => {
  const panel = (part = {}, shown: Partial<Board> = {}) =>
    inTurn(<PersonDetail data={patient(part)} />, { reloj: RUNNING, ...shown });

  test('in the queue: place, wait and what can be done', () => {
    const shown = panel({}, { cola: [queueRow()] });
    expect(text(shown)).toContain('Lugar 1 de la cola');
    // «Pedir box» is the button of the foot.
    expect(names(shown)).toContain('Elegir box');
    expect(names(shown)).toContain('Cambiar categoría');
  });

  test('in the queue: how long is left, or how late and why the place changed', () => {
    const left = text(
      panel({}, { cola: [queueRow({ espera_min: 4, objetivo_min: 10, excedido_min: 0 })] }),
    );
    expect(left).toContain('Le quedan 6 min');
    const raised = queueRow({
      categoria_triage: 4,
      categoria_efectiva: 3,
      escalada: true,
      motivo: 'espera 245 min > 2 x 120 min',
      espera_min: 245,
      objetivo_min: 120,
      excedido_min: 125,
    });
    const late = text(panel({}, { cola: [raised] }));
    expect(late).toContain('Atrasada 2 h 5 min');
    expect(late).toContain('Sube a C3');
    expect(late).toContain('Espera 245 min > 2 x 120 min.');
    const now = text(panel({}, { cola: [queueRow({ categoria_triage: 1, objetivo_min: 0 })] }));
    expect(now).toContain('atención inmediata');
    expect(now).not.toContain('Le quedan');
  });

  test('a request without an answer can be repeated, and an ended shift only corrects', () => {
    const asignacion = assignment({ estado: 'pendiente_de_box', box: null });
    const cola = [queueRow({ asignacion, evento_anulable: 'E-1' })];
    expect(names(panel({ asignaciones: [asignacion] }, { cola }))).toContain('Reintentar');
    const ended = names(panel({}, { cola, reloj: { ...RUNNING, hora: RUNNING.fin } }));
    expect(ended).toEqual(['Cambiar categoría']);
  });

  test('without triage: the arrival can be taken back only if it was registered here', () => {
    const of = (evento_anulable: string | null) =>
      names(
        panel(
          {},
          { esperando_triage: [untriagedRow({ paciente_id: 'PAC-204', evento_anulable })] },
        ),
      );
    expect(of('E-1')).toContain('Anular la llegada');
    expect(of(null)).not.toContain('Anular la llegada');
  });

  test('after leaving a box, only the exit can be taken back', () => {
    const [visit] = patient().episodios;
    const episodios = [
      { ...visit, etapa: 'alta', box: 'BOX-2', hora_cierre: '2026-12-16T09:00' } as const,
    ];
    expect(names(panel({ episodios, evento_anulable: 'E-9' }))).toEqual(['Anular la salida']);
    expect(names(panel({ episodios }))).toEqual([]);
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

  test('somebody in a box for long can be confirmed there; anybody else, not', () => {
    const [visit] = patient().episodios;
    const episodios = [{ ...visit, etapa: 'en_atencion', box: 'BOX-2' } as const];
    const of = (salida: CareRow['salida']) =>
      names(panel({ episodios }, { en_atencion: [careRow({ paciente_id: 'PAC-204', salida })] }));
    expect(of('por_confirmar')).toContain('Sigue aquí');
    expect(of('atrasada')).toContain('Sigue aquí');
    expect(of('en_plazo')).not.toContain('Sigue aquí');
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

test('no screen says that the request goes on alone as if waiting were enough, nor to free a box', () => {
  const root = new URL('../../web/src/', import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
    /\.tsx?$/.test(file),
  );
  expect(files.length).toBeGreaterThan(30);
  const wrong = files.filter((file) =>
    /lib[eé]ral[oa]|seguimos intentando/i.test(readFileSync(new URL(file, root), 'utf8')),
  );
  expect(wrong).toEqual([]);
});
