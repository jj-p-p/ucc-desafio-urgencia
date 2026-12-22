import { describe, expect, test, vi } from 'vitest';
import type { Board, ClockSpeed } from '../../../src/contract.ts';
import { createApi } from '../../../web/src/lib/api.ts';
import { App } from '../../../web/src/previous/App.tsx';
import { ConnectionNotice } from '../../../web/src/previous/components/ConnectionNotice.tsx';
import { Dashboard } from '../../../web/src/previous/components/Dashboard.tsx';
import {
  AlertList,
  EventLog,
  UnresolvedList,
  UntriagedList,
} from '../../../web/src/previous/components/lists.tsx';
import { MetricsView } from '../../../web/src/previous/components/MetricsView.tsx';
import { PatientDetail, PatientPanel } from '../../../web/src/previous/components/PatientPanel.tsx';
import { StartScreen } from '../../../web/src/previous/components/StartScreen.tsx';
import type { View } from '../../../web/src/previous/lib/preferences.ts';
import type { Session, SessionState } from '../../../web/src/previous/lib/session.ts';
import { elements, html, text } from '../html.ts';
import { alert, assignment, board, metrics, patient, queueRow, recentEvent } from '../sample.ts';
import { memoryStorage } from '../storage.ts';

const api = createApi(async () => Response.error());
const nothing = () => {};
const now = '2026-12-16T10:00';

describe('aplicación', () => {
  function app(state: SessionState, savedView?: string) {
    const storage = memoryStorage();
    if (savedView) storage.setItem('urgencia.vista', savedView);
    const session: Session = {
      getState: () => state,
      subscribe: () => nothing,
      start: nothing,
      create: async () => {},
      accept: nothing,
      retry: nothing,
      lose: nothing,
      hold: nothing,
    };
    return html(<App api={api} session={session} storage={storage} />);
  }

  const ready = (part: Partial<Board> = {}, sinConexionDesde: number | null = null) =>
    ({ fase: 'lista', board: board(part), sinConexionDesde, anuncio: 'Algo nuevo.' }) as const;

  test('cargando y falla inicial', () => {
    expect(text(app({ fase: 'cargando' }))).toContain('Cargando el turno.');
    const failed = text(app({ fase: 'fallida', mensaje: 'No hay conexión con el servicio.' }));
    expect(failed).toContain('No hay conexión con el servicio. Reintentar');
  });

  test('sin turno ofrece los dos tipos; si venció, lo dice', () => {
    const fresh = text(app({ fase: 'inicio', vencido: false }));
    expect(fresh).toContain('Abrir la jornada');
    expect(fresh).toContain('Abrir turno vacío');
    expect(fresh).not.toContain('ya no existe');
    expect(text(app({ fase: 'inicio', vencido: true }))).toContain('Ese turno ya no existe.');
  });

  test('el inicio explica las señales con el mismo texto que usa el tablero', () => {
    const start = text(app({ fase: 'inicio', vencido: false }));
    const row = queueRow({
      escalada: true,
      motivo: 'escalada de C4 a C3: espera 245 min > 2 x 120 min',
      asignacion: assignment({
        estado: 'pendiente_de_box',
        pendiente_desde: '2026-12-16T11:02',
      }),
    });
    const dashboard = text(app(ready({ cola: [row] })));
    for (const signal of ['Excedido por 31 min', 'Escalada de C4 a C3', 'Pendiente de box']) {
      expect(start).toContain(signal);
      expect(dashboard).toContain(signal);
    }
  });

  test('siempre avisa que es un prototipo con datos ficticios', () => {
    for (const state of [{ fase: 'cargando' }, ready()] satisfies SessionState[]) {
      expect(text(app(state))).toContain('Prototipo con datos ficticios');
    }
  });

  test('en línea muestra la hora del turno y anuncia lo nuevo con cortesía', () => {
    const markup = app(ready());
    expect(text(markup)).toContain('Hora del turno: 07:05');
    expect(text(markup)).toContain('En línea');
    expect(markup).toMatch(/aria-live="polite">Algo nuevo\.</);
  });

  test('dice si el reloj corre y a qué ritmo', () => {
    const { reloj } = board();
    expect(text(app(ready()))).toContain('Reloj en pausa');
    const running = (velocidad: ClockSpeed) =>
      text(app(ready({ reloj: { ...reloj, estado: 'en_marcha', velocidad } })));
    expect(running('real')).not.toContain('Reloj en pausa');
    expect(running('real')).toContain('16 de diciembre Hora real');
    expect(running(5)).toContain('16 de diciembre 5 min por segundo');
  });

  test('sin conexión conserva la cola y dice de cuándo son los datos', () => {
    const lostAt = Date.now() - 125_000;
    const content = text(app(ready({ cola: [queueRow()] }, lostAt)));
    expect(content).toContain('Sin conexión');
    expect(content).toContain('Datos de hace 2 min. Reconectando.');
    expect(content).toContain('Sigue PAC-204');
  });

  test('el primer elemento con foco salta a la cola, que existe', () => {
    const markup = app(ready());
    expect(markup.search(/<(?:a|button|input|select)[ >]/)).toBe(
      markup.indexOf('<a class="skip-link"'),
    );
    expect(markup).toContain('href="#cola"');
    expect(markup).toContain('id="cola"');
  });

  test('la vista de sala guardada se aplica, y se puede salir de ella', () => {
    const markup = app(ready({ cola: [queueRow()] }), 'sala');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>.*?Vista de sala/);
    expect(text(markup)).not.toContain('Demostración');
  });
});

test('la antigüedad nunca es negativa si el reloj del equipo se corrige', () => {
  const markup = html(<ConnectionNotice since={Date.now() + 60_000} onRetry={nothing} />);
  expect(text(markup)).toContain('hace menos de 1 min');
});

describe('tablero', () => {
  const render = (
    part: Partial<Board> = {},
    view: View = 'normal',
    staleSince: number | null = null,
  ) =>
    html(
      <Dashboard
        api={api}
        board={board(part)}
        staleSince={staleSince}
        view={view}
        onBoard={nothing}
        onPointer={nothing}
        onRetry={nothing}
        onNewTurn={nothing}
      />,
    );

  test('cola vacía: indica cómo seguir solo si queda jornada en pausa', () => {
    expect(text(render())).toContain('No hay personas en la cola. Reproduce la jornada');
    expect(render()).toContain('desde <a href="#demostracion">');
    const { reloj } = board();
    const live = text(render({ reloj: { ...reloj, eventos_por_reproducir: 0 } }));
    expect(live).toContain('No hay personas en la cola.');
    expect(live).not.toContain('Reproduce la jornada');
  });

  test('las dos preguntas van antes que la cola, y la cola antes que el seguimiento', () => {
    const markup = render({ cola: [queueRow()] });
    const order = ['sigue', 'excedidos', 'cola', 'demostracion', 'esperando-triage', 'alertas'];
    const positions = order.map((id) => markup.indexOf(`id="${id}"`));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  test('el aviso de datos viejos va después de la cola: al aparecer no la corre', () => {
    const markup = render({ cola: [queueRow()] }, 'normal', Date.now());
    expect(markup.indexOf('Datos de hace')).toBeGreaterThan(markup.indexOf('</aside>'));
    expect(render()).not.toContain('Datos de hace');
    expect(render({}, 'sala', Date.now())).toContain('Datos de hace');
  });

  test('en sala quedan la cola y los avisos, sin controles', () => {
    const alertas = [alert({ nivel: 1, tipo: 'pendiente_de_box' })];
    const markup = render({ cola: [queueRow()], alertas }, 'sala');
    expect(text(markup)).toContain('Pendiente de box');
    expect(text(markup)).toContain('Sigue PAC-204');
    expect(markup).not.toMatch(/<(?:input|select|form|button|a) /);
  });

  test('los enlaces internos apuntan a secciones que existen', () => {
    const markup = render({
      cola: [queueRow()],
      por_aclarar: [
        {
          paciente_id: 'PAC-242',
          causa: 'falta_llegada',
          categoria: 3,
          desde: now,
          eventos: ['EV-9004'],
          mensaje: 'Falta su llegada.',
          visita: null,
          hora_categoria: now,
          origen: 'sistema',
        },
      ],
    });
    const targets = [...markup.matchAll(/href="#([a-z-]+)"/g)].map(([, id]) => id);
    expect(targets).toEqual(['por-aclarar', 'demostracion', 'esperando-triage', 'alertas']);
    for (const id of targets) expect(markup).toContain(`id="${id}"`);
    expect(render()).not.toContain('href="#por-aclarar"');
  });

  test('los accesos cuentan solo las alertas vigentes', () => {
    const alertas = [alert(), alert({ alerta_id: 'a2', vigente: false })];
    expect(text(render({ alertas }))).toContain('Alertas (1)');
  });

  test('la demostración muestra el estado del sistema de camas y la caída simulada', () => {
    const markup = render({
      sistema_camas: { ...board().sistema_camas, estado: 'caido', fallas_seguidas: 16 },
      simulador: { semilla: 4821, caido: true, escala_de_tiempo: 1 },
    });
    expect(text(markup)).toContain('Caído, 16 fallas seguidas');
    expect(text(markup)).toContain('Semilla 4821.');
    expect(markup).toMatch(/role="switch"[^>]*aria-checked="true"/);
  });

  test('el control del reloj ofrece lo contrario de lo que hace', () => {
    const { reloj } = board();
    expect(text(render())).toContain('Reproducir');
    const running = render({ reloj: { ...reloj, estado: 'en_marcha', velocidad: 15 } });
    expect(text(running)).toContain('Pausar');
    expect(running).toMatch(/<option value="15" selected="">/);
  });

  test('ofrece ir a los cortes oficiales solo en la jornada de ejemplo y si no han pasado', () => {
    const { reloj, turno } = board();
    const passed = render({ reloj: { ...reloj, hora: '2026-12-16T11:05' } });
    const goTo = (time: string) =>
      elements(passed, 'button').find((button) => text(button) === `Ir a las ${time}`);
    expect(goTo('11:05')).toContain('aria-disabled="true"');
    expect(goTo('12:00')).toContain('aria-disabled="false"');
    expect(text(render({ turno: { ...turno, datos: 'vacio' } }))).not.toContain('Ir a las');
  });
});

describe('seguimiento', () => {
  test('por aclarar: quién, por qué y qué evento; sin nadie, no aparece', () => {
    const row = {
      paciente_id: 'PAC-242',
      causa: 'falta_llegada' as const,
      categoria: 3 as const,
      desde: '2026-12-16T09:30',
      eventos: ['EV-9004'],
      mensaje: 'PAC-242 tiene triage C3 de las 09:30, pero no su llegada.',
      visita: null,
      hora_categoria: '2026-12-16T09:30',
      origen: 'sistema' as const,
    };
    const content = text(html(<UnresolvedList rows={[row]} now={now} onOpen={nothing} />));
    expect(content).toContain('PAC-242 C3 desde 09:30');
    expect(content).toContain('pero no su llegada. Sin aceptar: EV-9004');
    expect(html(<UnresolvedList rows={[]} now={now} onOpen={nothing} />)).toBe('');
  });

  test('esperando triage: muestra cinco y dice cuántos son en total', () => {
    const rows = Array.from({ length: 6 }, (_, index) => ({
      paciente_id: `PAC-${index}`,
      hora_llegada: '2026-12-15T23:50',
      espera_min: 610,
      visita: `EV-${index}:0`,
      evento_anulable: null,
    }));
    const markup = html(<UntriagedList rows={rows} now={now} onOpen={nothing} />);
    expect(elements(markup, 'li')).toHaveLength(5);
    expect(text(markup)).toContain('Ver los 6');
    expect(text(markup)).toContain('610 min llegó 15-12 23:50');
    const five = html(<UntriagedList rows={rows.slice(1)} now={now} onOpen={nothing} />);
    expect(text(five)).not.toContain('Ver los');
  });

  test('alertas: cuenta las vigentes y aparta las que ya no lo están', () => {
    const rows = [alert(), alert({ alerta_id: 'a2', vigente: false, mensaje: 'Resuelta.' })];
    const content = text(html(<AlertList rows={rows} now={now} onOpen={nothing} />));
    expect(content).toContain('Alertas vigentes 1');
    expect(content).toContain('Sin vigencia (1)');
    expect(content.indexOf('Resuelta.')).toBeGreaterThan(content.indexOf('Sin vigencia'));
    expect(content).not.toContain('No hay alertas vigentes.');
    const none = text(html(<AlertList rows={[]} now={now} onOpen={nothing} />));
    expect(none).toContain('No hay alertas vigentes.');
    expect(none).not.toContain('Sin vigencia');
  });

  test('eventos: lo que se respondió, el motivo y lo que cambió después', () => {
    const rows = [
      recentEvent({
        resultado: 'rechazado',
        codigo_rechazo: 'sin_llegada',
        motivo: 'Falta la llegada.',
        atrasado: true,
      }),
      recentEvent({ resultado: 'duplicado', conflicto: true }),
    ];
    const content = text(html(<EventLog rows={rows} now={now} onOpen={nothing} />));
    expect(content).toContain('Rechazado EV-1, atrasado');
    expect(content).toContain('Falta la llegada. Después se aceptó.');
    expect(content).toContain('Repetido');
    expect(content).toContain('se conserva el primero');
  });

  test('métricas: sin atendidos no muestra un cero engañoso', () => {
    const markup = html(<MetricsView metrics={metrics()} />);
    const rows = elements(markup, 'tr').map(text);
    expect(rows).toContain('C1 0 0 Sin datos Sin datos');
    expect(rows).toContain('C2 8 3 42 min 97 min');
    expect(text(markup)).toContain('2 de 7');
    expect(text(markup)).toContain('2,4 s, Sin datos');
  });
});

describe('panel de una persona', () => {
  const detail = (person = patient(), current = board()) =>
    text(
      html(
        <PatientDetail patient={person} board={current} onRequest={vi.fn()} onRelease={vi.fn()} />,
      ),
    );
  const [episode] = patient().episodios;
  if (!episode) throw new Error('Falta el episodio de ejemplo');

  test('en la cola: lugar, espera y pedir box', () => {
    const cola = [queueRow({ paciente_id: 'PAC-1' }), queueRow({ posicion: 3 })];
    const content = detail(patient(), board({ cola }));
    expect(content).toContain('Lugar 3 de la cola');
    expect(content).toContain('Pedir box para PAC-204');
    expect(content).toContain('Visita 1: en la cola');
  });

  test('si salió de la cola, muestra su nueva etapa y ya no permite pedir', () => {
    const attended = {
      ...episode,
      etapa: 'en_atencion' as const,
      hora_atencion: '2026-12-16T09:00',
      box: 'BOX-2',
    };
    const content = detail(patient({ episodios: [attended] }));
    expect(content).toContain('Visita 1: en atención');
    expect(content).toContain('Llegada 06:11 Triage 06:24 Inicio de atención 09:00');
    expect(content).not.toContain('Cierre');
    expect(content).toContain('Box de atención BOX-2');
    expect(content).not.toContain('Pedir box');
  });

  test('la visita más reciente va primero', () => {
    const content = detail(
      patient({
        episodios: [
          { ...episode, etapa: 'alta' },
          { ...episode, episodio: 2 },
        ],
      }),
    );
    expect(content.indexOf('Visita 2')).toBeLessThan(content.indexOf('Visita 1'));
  });

  test('un box sin uso dice qué hacer y se puede confirmar', () => {
    const content = detail(
      patient({
        asignaciones: [
          assignment({ estado: 'box_sin_uso', box: 'BOX-4', intentos_totales: 4, rondas: 2 }),
        ],
      }),
    );
    expect(content).toContain('BOX-4 quedó reservado para PAC-204. Libéralo');
    expect(content).toContain('Ya liberé BOX-4');
    expect(content).toContain('4 en 2 rondas');
  });

  test('una solicitud ya cerrada muestra su box y no pide liberar nada', () => {
    const closed = assignment({ estado: 'cerrada', box: 'BOX-1', ultimo_resultado: 'asignado' });
    const content = detail(patient({ asignaciones: [closed] }));
    expect(content).toContain('Cerrada, con BOX-1.');
    expect(content).toContain('1 en 1 ronda Último resultado box asignado');
    expect(content).not.toContain('Ya liberé');
  });

  test('el historial marca lo que una corrección dejó sin efecto y lo registrado después', () => {
    const entry = {
      secuencia: 10,
      tipo: 'cambio_de_estado' as const,
      hora: '2026-12-16T06:24',
      registrada_a_las: '2026-12-16T06:24',
      registrada_en: '2026-12-22T14:00:00.000Z',
      paciente_id: 'PAC-204',
      estado_anterior: null,
      estado_nuevo: null,
      detalle: 'Triage C5.',
      corrige: null,
      origen: 'sistema' as const,
    };
    const correction = {
      ...entry,
      secuencia: 11,
      tipo: 'correccion' as const,
      registrada_a_las: '2026-12-16T06:50',
      detalle: 'Llegó un triage anterior.',
      corrige: 10,
    };
    const [first, last] = elements(
      html(
        <PatientDetail
          patient={patient({ historial: [entry, correction] })}
          board={board()}
          onRequest={vi.fn()}
          onRelease={vi.fn()}
        />,
      ),
      'li',
    ).map(text);
    expect(first).toContain('Sin efecto por una corrección posterior');
    expect(first).not.toContain('Registrado a las');
    expect(last).toContain('Registrado a las 06:50');
    expect(last).not.toContain('Sin efecto');
  });

  test('en teléfono el panel tapa la página: también dice de cuándo son los datos', () => {
    const panel = (staleSince: number | null) =>
      text(
        html(
          <PatientPanel
            api={api}
            board={board()}
            patientId="PAC-204"
            staleSince={staleSince}
            onRequest={vi.fn()}
            onRetry={nothing}
            onClose={nothing}
          />,
        ),
      );
    expect(panel(Date.now() - 125_000)).toContain('Datos de hace 2 min. Reconectando.');
    expect(panel(null)).not.toContain('Datos de hace');
  });

  test('si está por aclarar, el motivo va primero', () => {
    const content = detail(
      patient({ episodios: [] }),
      board({
        por_aclarar: [
          {
            paciente_id: 'PAC-204',
            causa: 'falta_llegada',
            categoria: 2,
            desde: now,
            eventos: ['EV-1'],
            mensaje: 'Falta su llegada.',
            visita: null,
            hora_categoria: now,
            origen: 'sistema',
          },
        ],
      }),
    );
    expect(content).toMatch(/^Falta su llegada\./);
  });
});

test('quien elige otro turno puede volver al que tiene abierto', () => {
  const start = (onBack?: () => void) =>
    text(html(<StartScreen expired={false} onCreate={async () => {}} onBack={onBack} />));
  expect(start(nothing)).toContain('Volver al turno abierto');
  expect(start()).not.toContain('Volver');
});
