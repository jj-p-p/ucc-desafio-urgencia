import { describe, expect, test } from 'vitest';
import type { EventType, RecentEvent } from '../../src/contract.ts';
import {
  batchText,
  eventKeys,
  laterChange,
  receiptText,
  toIncomingEvent,
} from '../../web/src/lib/events.ts';
import { receipt, recentEvent } from './sample.ts';

const draft = {
  event_id: ' EV-9 ',
  paciente_id: ' PAC-300 ',
  fecha_hora: '2026-12-16T10:00',
  categoria: 4 as const,
  box: ' BOX-2 ',
};
const base = { event_id: 'EV-9', paciente_id: 'PAC-300', fecha_hora: '2026-12-16T10:00' };

test.each<[EventType, object]>([
  ['llegada', {}],
  ['triage', { categoria: 4 }],
  ['inicio_atencion', { box: 'BOX-2' }],
  ['alta', {}],
  ['hospitalizacion', {}],
])('un evento de tipo %s lleva solo sus campos', (tipo, extra) => {
  expect(toIncomingEvent({ ...draft, tipo })).toEqual({ ...base, tipo, ...extra });
});

describe('respuesta a un evento', () => {
  const event = { ...base, tipo: 'triage', categoria: 2 } as const;
  const recent = [
    recentEvent({ event_id: 'EV-2', evento: { ...event, event_id: 'EV-2' } }),
    recentEvent({ event_id: 'EV-4', evento: { ...base, event_id: 'EV-4', tipo: 'alta' } }),
  ];
  const answer = (part: Parameters<typeof receipt>[0]) => receiptText(receipt(part), event, recent);

  test('aceptado: qué, de quién y a qué hora, sin nombrar códigos', () => {
    expect(answer({})).toBe(
      'Se registró el triage C2 de PAC-300, a las 10:00. Abre PAC-300 para ver dónde está ahora.',
    );
  });

  test('dice qué otros hechos cambiaron con él', () => {
    const content = answer({ reconsiderados: ['EV-2'], invalidados: ['EV-4'] });
    expect(content).toContain(
      'También se registró el triage C2 de PAC-300, que antes se había rechazado.',
    );
    expect(content).toContain('Dejó de contar el alta de PAC-300.');
  });

  test('rechazado con su motivo, repetido, y con un código ya usado', () => {
    expect(answer({ resultado: 'rechazado', motivo: 'Falta la llegada.' })).toBe(
      'Falta la llegada.',
    );
    expect(answer({ resultado: 'duplicado' })).toBe(
      'Ya estaba registrado: el triage C2 de PAC-300. No se repitió.',
    );
    expect(answer({ resultado: 'duplicado', motivo: 'Falta la llegada.' })).toBe(
      'Ya se había recibido y sigue sin registrarse. Falta la llegada.',
    );
    expect(answer({ resultado: 'duplicado', conflicto: true })).toBe(
      'Ya existía con otros datos. Se conserva lo primero.',
    );
  });
});

describe('respuesta a un lote', () => {
  const summary = { recibidos: 3, aceptados: 1, duplicados: 1, rechazados: 1, resultados: [] };

  test('completo, con sus cuentas', () => {
    expect(batchText({ ...summary, invalidos: [], sin_procesar: null })).toBe(
      '3 eventos leídos. Aceptados: 1. Repetidos: 1. Con código ya usado: 0. Rechazados: 1.',
    );
    expect(batchText({ ...summary, recibidos: 1, invalidos: [], sin_procesar: null })).toMatch(
      /^1 evento leído\./,
    );
  });

  test('con rechazos o códigos usados dice el primero y por qué', () => {
    const rejected = { resultado: 'rechazado', codigo_rechazo: 'fuera_de_ventana' } as const;
    const content = batchText({
      ...summary,
      resultados: [
        receipt({ event_id: 'EV-1', resultado: 'duplicado', conflicto: true }),
        receipt({ ...rejected, event_id: 'EV-3', motivo: 'PAC-3: la hora no es de este turno.' }),
        receipt({ ...rejected, event_id: 'EV-4', motivo: 'Otro.' }),
      ],
      invalidos: [],
      sin_procesar: null,
    });
    expect(content).toContain('Repetidos: 0. Con código ya usado: 1.');
    expect(content).toContain('PAC-3: la hora no es de este turno.');
    expect(content).toContain('EV-1: Ya existía con otros datos.');
    expect(content).not.toContain('Otro.');
  });

  test('suma lo que no se pudo leer y lo que no cupo', () => {
    const content = batchText({
      ...summary,
      invalidos: [
        { linea: 3, mensaje: 'Falta paciente_id.' },
        { linea: 5, mensaje: 'No es JSON.' },
      ],
      sin_procesar: { desde_linea: 9, cantidad: 12, mensaje: 'El turno llegó a su tope.' },
    });
    expect(content).toContain('14 líneas sin guardar; la primera es la 3: Falta paciente_id.');
    const only = batchText({
      ...summary,
      invalidos: [{ linea: 3, mensaje: 'No es JSON.' }],
      sin_procesar: null,
    });
    expect(only).toContain('1 línea sin guardar, la 3: No es JSON.');
  });
});

describe('qué cambió desde la respuesta', () => {
  const accepted = { aceptado: true, codigo_rechazo: null, motivo: null, anulado: false };
  const rejected = {
    aceptado: false,
    codigo_rechazo: 'sin_llegada' as const,
    motivo: 'Falta la llegada.',
    anulado: false,
  };
  const wasRejected = { resultado: 'rechazado', codigo_rechazo: 'sin_llegada' } as const;
  const repeatedRejection = { resultado: 'duplicado', codigo_rechazo: 'sin_llegada' } as const;

  test.each<[string, Partial<RecentEvent>, string | null]>([
    ['aceptado y vigente', { vigente: accepted }, null],
    ['rechazado y vigente', { ...wasRejected, vigente: rejected }, null],
    ['repetido de un aceptado', { resultado: 'duplicado', vigente: accepted }, null],
    ['repetido de un rechazado', { ...repeatedRejection, vigente: rejected }, null],
    ['rechazado que después vale', { ...wasRejected, vigente: accepted }, 'Después se aceptó.'],
    [
      'repetido de un rechazado que después vale',
      { ...repeatedRejection, vigente: accepted },
      'Después se aceptó.',
    ],
    [
      'aceptado que dejó de valer',
      { vigente: rejected },
      'Después dejó de contar. Falta la llegada.',
    ],
    [
      'aceptado que dejó de valer, sin motivo',
      { vigente: { ...rejected, motivo: null } },
      'Después dejó de contar.',
    ],
    ['anulado en pantalla', { vigente: { ...rejected, anulado: true } }, 'Se anuló en pantalla.'],
  ])('%s', (_, part, expected) => {
    expect(laterChange(recentEvent(part))).toBe(expected);
  });
});

test('cada recepción conserva su clave al llegar otra, aunque la lista ya esté llena', () => {
  const ids = ['EV-4', 'EV-3', 'EV-1', 'EV-2', 'EV-1'];
  const events = ids.map((event_id) => recentEvent({ event_id }));
  const before = eventKeys(events);
  expect(new Set(before).size).toBe(5);
  // Entra una y, con el tope alcanzado, sale la más antigua de otro evento.
  const full = [...events.slice(0, 4), recentEvent({ event_id: 'EV-0' })];
  const next = [recentEvent({ event_id: 'EV-5' }), ...full.slice(0, 4)];
  expect(eventKeys(next).slice(1)).toEqual(eventKeys(full).slice(0, 4));
});
