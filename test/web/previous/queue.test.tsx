import { describe, expect, test } from 'vitest';
import type { AssignmentView, QueueRow } from '../../../src/contract.ts';
import { AlertBand } from '../../../web/src/previous/components/AlertBand.tsx';
import { requestLabel } from '../../../web/src/previous/components/AssignAction.tsx';
import { ExceededList } from '../../../web/src/previous/components/ExceededList.tsx';
import { NextPatientCard } from '../../../web/src/previous/components/NextPatientCard.tsx';
import { BoxStatus } from '../../../web/src/previous/components/pieces.tsx';
import { QueueTable } from '../../../web/src/previous/components/QueueTable.tsx';
import { SummaryStrip } from '../../../web/src/previous/components/SummaryStrip.tsx';
import { elements, html, text } from '../html.ts';
import { alert, assignment, board, queueRow } from '../sample.ts';

const actions = { onOpen: () => {}, onRequest: async () => {} };
/** En la pantalla de sala no hay nada que abrir ni pedir. */
const room = { onOpen: undefined, onRequest: undefined };

const second = queueRow({
  paciente_id: 'PAC-221',
  posicion: 2,
  categoria_efectiva: 3,
  espera_min: 12,
  objetivo_min: 60,
  excedido_min: 0,
});

describe('estado del box', () => {
  const pending = { pendiente_desde: '2026-12-16T11:02' };

  test.each<[string, Partial<AssignmentView>, string, string | null]>([
    [
      'primera ronda',
      { estado: 'solicitando', intento_actual: 2 },
      'Pidiendo box intento 2 de 3',
      null,
    ],
    [
      'pendiente',
      { estado: 'pendiente_de_box', ...pending },
      'Pendiente de box desde las 11:02',
      'Reintentar',
    ],
    [
      'reintento de fondo: sigue pendiente',
      { estado: 'solicitando', intento_actual: 1, ...pending },
      'Pendiente de box intento 1 de 3',
      null,
    ],
    ['asignado', { estado: 'asignado', box: 'BOX-3' }, 'BOX-3 asignado', null],
    [
      'requiere revisión',
      { estado: 'requiere_revision' },
      'Requiere revisión solicitud sin resolver',
      'Reintentar',
    ],
    ['sin uso', { estado: 'box_sin_uso', box: 'BOX-4' }, 'BOX-4 sin uso quedó reservado', null],
    [
      'reemplazada',
      { estado: 'reemplazada' },
      'Atención sin box confirmado falta saber si quedó uno reservado',
      null,
    ],
    ['cerrada', { estado: 'cerrada', box: 'BOX-1' }, '', 'Pedir box'],
  ])('%s', (_, part, status, action) => {
    const view = assignment(part);
    expect(text(html(<BoxStatus assignment={view} />))).toBe(status);
    expect(requestLabel(view)).toBe(action);
  });

  test('sin solicitud se puede pedir', () => {
    expect(requestLabel(null)).toBe('Pedir box');
  });
});

describe('quien sigue', () => {
  const render = (
    queue: QueueRow[],
    nextWithoutBox: string | null,
    handlers: typeof actions | typeof room = actions,
  ) => html(<NextPatientCard queue={queue} nextWithoutBox={nextWithoutBox} {...handlers} />);
  const card = (queue: QueueRow[], nextWithoutBox: string | null) =>
    text(render(queue, nextWithoutBox));

  test('es siempre la primera fila que manda el servidor, con su espera y objetivo', () => {
    const content = card([queueRow(), second], 'PAC-204');
    expect(content).toContain('Sigue PAC-204 C2');
    expect(content).toContain('Espera 41 min; objetivo 10.');
    expect(content).toContain('Excedido por 31 min');
    expect(content).toContain('Pedir box para PAC-204');
    expect(content).not.toContain('Falta pedir');
    expect(content).not.toContain('mantiene su lugar');
  });

  test('si ya tiene box pedido, nombra a la primera a la que falta', () => {
    const first = queueRow({ asignacion: assignment({ estado: 'asignado', box: 'BOX-3' }) });
    const content = card([first, second], 'PAC-221');
    expect(content).toContain('Sigue PAC-204');
    expect(content).toContain('BOX-3 asignado');
    expect(content).toContain('Falta pedir box para PAC-221, C3.');
  });

  test('el único botón principal es el del próximo box por pedir', () => {
    const primary = (queue: QueueRow[], nextWithoutBox: string | null) =>
      elements(
        html(<NextPatientCard queue={queue} nextWithoutBox={nextWithoutBox} {...actions} />),
        'button',
      )
        .filter((button) => button.includes('button-primary'))
        .map(text);
    expect(primary([queueRow(), second], 'PAC-204')).toEqual(['Pedir box para PAC-204']);
    const pending = queueRow({
      asignacion: assignment({ estado: 'pendiente_de_box', pendiente_desde: '2026-12-16T11:02' }),
    });
    expect(primary([pending, second], 'PAC-221')).toEqual(['Pedir box para PAC-221']);
    expect(primary([pending], null)).toEqual([]);
  });

  test('pendiente de box: explica que mantiene su lugar', () => {
    const asignacion = assignment({
      estado: 'pendiente_de_box',
      pendiente_desde: '2026-12-16T11:02',
    });
    expect(card([queueRow({ asignacion })], null)).toContain(
      'Sin respuesta del sistema de camas. PAC-204 mantiene su lugar en la cola y seguimos intentando.',
    );
  });

  test('en la pantalla de sala se ve lo mismo, sin botones', () => {
    const markup = render([queueRow({ asignacion: assignment() }), second], 'PAC-221', room);
    expect(text(markup)).toContain('Sigue PAC-204');
    expect(text(markup)).toContain('Pidiendo box');
    expect(text(markup)).toContain('Falta pedir box para PAC-221');
    expect(markup).not.toContain('<button');
  });

  test('con la cola vacía no inventa a nadie', () => {
    expect(card([], null)).toBe('');
  });
});

describe('excedidos', () => {
  const late = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      queueRow({ paciente_id: `PAC-${index}`, excedido_min: index + 1 }),
    );
  const render = (queue: QueueRow[], { onOpen }: typeof actions | typeof room = actions) =>
    html(<ExceededList queue={queue} onOpen={onOpen} />);

  test('nombra solo a quienes pasaron su objetivo, en el orden del servidor', () => {
    const markup = render([
      queueRow({ paciente_id: 'PAC-9', excedido_min: 5 }),
      second,
      queueRow({ excedido_min: 31 }),
    ]);
    expect(text(markup)).toContain('Excedidos 2');
    expect(elements(markup, 'li').map(text)).toEqual([
      'C2 PAC-9 excedido por + 5 min',
      'C2 PAC-204 excedido por + 31 min',
    ]);
  });

  test('si nadie pasó su objetivo, lo dice', () => {
    expect(text(render([second]))).toBe('Excedidos 0 Nadie ha pasado su tiempo objetivo.');
  });

  test('hasta doce se ven todos; con más, dice cuántos son y deja abrir la lista', () => {
    expect(elements(render(late(12)), 'li')).toHaveLength(12);
    expect(text(render(late(12)))).not.toContain('Ver los');
    const many = render(late(13));
    expect(elements(many, 'li')).toHaveLength(12);
    expect(many).toMatch(/aria-expanded="false"[^>]*>Ver los 13</);
  });

  test('en la pantalla de sala no hay nada que abrir, pero se sabe cuántos faltan', () => {
    const markup = render(late(15), room);
    expect(text(markup)).toContain('Excedidos 15 y 3 más en la cola');
    expect(elements(markup, 'li')).toHaveLength(12);
    expect(markup).not.toContain('<button');
  });

  test('con la cola vacía no ocupa lugar', () => {
    expect(render([])).toBe('');
  });
});

describe('cola', () => {
  const escalated = queueRow({
    paciente_id: 'PAC-104',
    posicion: 1,
    categoria_efectiva: 3,
    escalada: true,
    motivo: 'escalada de C4 a C3: espera 245 min > 2 x 120 min',
    espera_min: 245,
    objetivo_min: 120,
    excedido_min: 125,
  });
  const render = (
    queue: QueueRow[],
    alerts = [alert()],
    handlers: typeof actions | typeof room = actions,
  ) => html(<QueueTable queue={queue} alerts={alerts} {...handlers} />);

  test('respeta el orden del servidor aunque parezca equivocado', () => {
    const rows = elements(render([second, escalated, queueRow()]), 'tr').slice(1);
    expect(rows.map((row) => text(row).match(/PAC-\d+/)?.[0])).toEqual([
      'PAC-221',
      'PAC-104',
      'PAC-204',
    ]);
  });

  test('es una tabla con encabezados de columna y de fila', () => {
    const markup = render([queueRow()]);
    expect(markup).toContain('aria-labelledby="cola"');
    expect(elements(markup, 'th').filter((cell) => cell.includes('scope="col"'))).toHaveLength(6);
    const rowHeader = elements(markup, 'th').find((cell) => cell.includes('scope="row"'));
    expect(text(rowHeader ?? '')).toBe('PAC-204');
  });

  test('cada fila muestra espera, objetivo, exceso y el motivo del escalamiento', () => {
    const content = text(render([escalated]));
    expect(content).toContain('245 min objetivo 120');
    expect(content).toContain('Excedido por 125 min');
    expect(content).toContain('Escalada de C4 a C3 espera 245 min > 2 x 120 min');
  });

  test('solo quien pasó su objetivo aparece como excedida, con texto y marca', () => {
    const [, first, other] = elements(render([queueRow(), second]), 'tr');
    expect(first).toContain('data-exceeded="true"');
    expect(first).toContain('Excedido por');
    expect(other).toContain('data-exceeded="false"');
    expect(other).not.toContain('Excedido por');
  });

  test('cada botón dice para quién es', () => {
    const markup = render([second, queueRow()]);
    const names = elements(markup, 'button').map(text);
    expect(names).toEqual([
      'PAC-221',
      'Pedir box para PAC-221',
      'PAC-204',
      'Pedir box para PAC-204',
    ]);
  });

  test('la acción que se repite en cada fila no compite con la principal', () => {
    const buttons = elements(render([second, queueRow()]), 'button').filter((button) =>
      button.includes('Pedir box'),
    );
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toContain('class="button button-quiet"');
  });

  test('destaca la fila con el nivel del aviso vigente que manda el servidor', () => {
    const [, first, other] = elements(
      render([queueRow(), second], [alert({ tipo: 'pendiente_de_box', nivel: 1 })]),
      'tr',
    );
    expect(first).toContain('data-level="1"');
    expect(other).not.toContain('data-level');
  });

  test('en la pantalla de sala no se puede pedir ni abrir, pero se ve el estado', () => {
    const asignacion = assignment({ estado: 'asignado', box: 'BOX-7' });
    const markup = render([queueRow({ asignacion }), second], [], room);
    expect(text(markup)).toContain('BOX-7 asignado');
    expect(text(markup)).toContain('PAC-221');
    expect(markup).not.toContain('<button');
  });
});

describe('banda de avisos', () => {
  const band = (alerts: Parameters<typeof AlertBand>[0]['alerts']) =>
    text(html(<AlertBand alerts={alerts} queue={[]} onOpen={() => {}} />));

  test('un solo aviso se muestra con su mensaje completo', () => {
    const only = alert({ tipo: 'pendiente_de_box', nivel: 1, mensaje: 'Seguimos intentando.' });
    expect(band([only])).toBe('Pendiente de box PAC-204 Seguimos intentando.');
  });

  test('varios del mismo tipo se agrupan con su cantidad', () => {
    const alerts = ['PAC-1', 'PAC-2'].map((paciente_id) =>
      alert({ alerta_id: paciente_id, paciente_id, tipo: 'pendiente_de_box', nivel: 1 }),
    );
    expect(band(alerts)).toBe('Pendiente de box (2) PAC-1 PAC-2');
  });

  test('en una caída larga nombra a cuatro y lleva a la lista con todos', () => {
    const pending = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        alert({
          alerta_id: `p${index}`,
          paciente_id: `PAC-${index}`,
          tipo: 'pendiente_de_box',
          nivel: 1,
        }),
      );
    expect(band(pending(4))).toBe('Pendiente de box (4) PAC-0 PAC-1 PAC-2 PAC-3');
    expect(band(pending(20))).toBe('Pendiente de box (20) PAC-0 PAC-1 PAC-2 PAC-3 y 16 más');
    expect(html(<AlertBand alerts={pending(5)} queue={[]} onOpen={() => {}} />)).toContain(
      'href="#alertas"',
    );
    // En la pantalla de sala esa lista no está y los códigos no abren nada.
    const inRoom = html(<AlertBand alerts={pending(5)} queue={[]} onOpen={undefined} />);
    expect(text(inRoom)).toBe('Pendiente de box (5) PAC-0 PAC-1 PAC-2 PAC-3 y 1 más');
    expect(inRoom).not.toMatch(/<a|<button/);
  });

  test('con avisos de distinto tipo dice solo qué y quiénes, para no empujar a quien sigue', () => {
    const alerts = [
      alert({ alerta_id: '1', tipo: 'sistema_camas_caido', nivel: 1, paciente_id: null }),
      alert({ alerta_id: '2', tipo: 'por_aclarar', nivel: 1 }),
    ];
    expect(band(alerts)).toBe('Sistema de camas caído Por aclarar PAC-204');
  });

  test('sin avisos de nivel 1 no ocupa lugar', () => {
    const markup = html(<AlertBand alerts={[alert({ nivel: 2 })]} queue={[]} onOpen={() => {}} />);
    expect(markup).toBe('');
  });
});

describe('resumen', () => {
  const base = board().resumen;

  test('cuenta por categoría y avisa la saturación con su umbral', () => {
    const summary = {
      ...base,
      esperando: 9,
      pendientes_de_box: 2,
      en_atencion: 7,
      por_categoria: [{ categoria: 3 as const, esperando: 6, excedidos: 1 }],
      saturacion: { esperando_c3: 6, umbral: 5, sobre_umbral: true },
    };
    const content = text(html(<SummaryStrip summary={summary} />));
    expect(content).toContain('En la cola 9 Pendientes de box 2 En atención 7 C3 6');
    expect(content).toContain('Saturación. 6 personas en C3 esperando. El umbral es 5.');
  });

  test('la saturación la decide el servidor, no el conteo', () => {
    const summary = { ...base, saturacion: { esperando_c3: 9, umbral: 5, sobre_umbral: false } };
    expect(text(html(<SummaryStrip summary={summary} />))).not.toContain('Saturación');
  });
});
