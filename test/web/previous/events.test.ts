import { describe, expect, test } from 'vitest';
import type { EventType, RecentEvent } from '../../../src/contract.ts';
import {
  batchText,
  eventKeys,
  laterChange,
  receiptText,
  toIncomingEvent,
} from '../../../web/src/previous/lib/events.ts';
import { receipt, recentEvent } from '../sample.ts';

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
  test('aceptado, con los otros eventos que cambiaron', () => {
    const text = receiptText(
      receipt({ reconsiderados: ['EV-2', 'EV-3'], invalidados: ['EV-4', 'EV-5'] }),
    );
    expect(text).toBe(
      'EV-1: aceptado. Ahora se aceptan: EV-2, EV-3. Dejaron de valer: EV-4, EV-5.',
    );
  });

  test('rechazado con su motivo, y repetido en conflicto', () => {
    expect(receiptText(receipt({ resultado: 'rechazado', motivo: 'Falta la llegada.' }))).toBe(
      'EV-1: rechazado. Falta la llegada.',
    );
    expect(receiptText(receipt({ resultado: 'duplicado', conflicto: true }))).toBe(
      'EV-1: repetido. Ya existía con otro contenido; se conserva el primero.',
    );
  });
});

describe('respuesta a un lote', () => {
  const summary = { recibidos: 3, aceptados: 1, duplicados: 1, rechazados: 1, resultados: [] };

  test('concuerda los números', () => {
    const counts = { recibidos: 1, aceptados: 0, duplicados: 2, rechazados: 3, resultados: [] };
    const invalidos = [{ linea: 1, mensaje: 'No es JSON.' }];
    const sin_procesar = { desde_linea: 2, cantidad: 1, mensaje: 'Tope.' };
    const content = batchText({ ...counts, invalidos, sin_procesar });
    expect(content).toBe(
      '1 evento recibido: 0 aceptados, 2 repetidos y 3 rechazados. ' +
        '1 línea sin leer; la primera es la 1: No es JSON. ' +
        'Sin guardar: 1 línea desde la 2. Tope.',
    );
  });

  test('con rechazos dice cuál fue el primero y por qué', () => {
    const rejected = { resultado: 'rechazado', codigo_rechazo: 'fuera_de_ventana' } as const;
    const text = batchText({
      ...summary,
      resultados: [
        receipt(),
        receipt({ ...rejected, event_id: 'EV-3', motivo: 'La hora no es de este turno.' }),
        receipt({ ...rejected, event_id: 'EV-4', motivo: 'Otro.' }),
      ],
      invalidos: [],
      sin_procesar: null,
    });
    expect(text).toMatch(/1 rechazado\. Primer rechazo, EV-3: La hora no es de este turno\.$/);
  });

  test('completo', () => {
    expect(batchText({ ...summary, invalidos: [], sin_procesar: null })).toBe(
      '3 eventos recibidos: 1 aceptado, 1 repetido y 1 rechazado.',
    );
  });

  test('dice qué no se pudo leer y desde dónde no se guardó por el tope del turno', () => {
    const text = batchText({
      ...summary,
      invalidos: [
        { linea: 3, mensaje: 'Falta paciente_id.' },
        { linea: 5, mensaje: 'No es JSON.' },
      ],
      sin_procesar: { desde_linea: 9, cantidad: 12, mensaje: 'El turno llegó a su tope.' },
    });
    expect(text).toContain('2 líneas sin leer; la primera es la 3: Falta paciente_id.');
    expect(text).toContain('Sin guardar: 12 líneas desde la 9. El turno llegó a su tope.');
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
      'Después dejó de valer. Falta la llegada.',
    ],
    [
      'aceptado que dejó de valer, sin motivo',
      { vigente: { ...rejected, motivo: null } },
      'Después dejó de valer.',
    ],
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
