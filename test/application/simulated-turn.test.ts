import { describe, expect, test } from 'vitest';
import type { CreateTurnRequest } from '../../src/contract.ts';
import {
  arrival,
  emptyTurn,
  errorCode,
  MINUTE,
  officialTurn,
  simulatedTurn,
  startService,
  time,
  triage,
  waiting,
} from './support.ts';

type SimulatedTurn = ReturnType<typeof simulatedTurn>;

const received = ({ store, turnId }: Pick<SimulatedTurn, 'store' | 'turnId'>) =>
  store.receipts(turnId).map(({ event }) => event);

describe('crear un turno simulado', () => {
  test.each(['persona', 'simulacion'] as const)('parte en pausa a las 09:20 (%s)', (decide) => {
    const { board } = simulatedTurn(decide);
    expect(board()).toMatchObject({
      turno: { datos: 'simulada', decide },
      reloj: {
        hora: time('09:20'),
        estado: 'en_pausa',
        velocidad: decide === 'persona' ? 0.5 : 1,
        inicio: time('06:00'),
        ultimo_evento_guion: time('17:27'),
      },
      simulador: { semilla: 1 },
    });
  });

  test('quién decide se conserva al reiniciar, y en los demás turnos no hay', () => {
    const turn = simulatedTurn('persona');
    expect(turn.restart().app.board(turn.turnId).turno).toMatchObject({
      datos: 'simulada',
      decide: 'persona',
    });
    expect(officialTurn().board().turno).toMatchObject({ datos: 'oficial', decide: null });
    expect(emptyTurn().board().turno).toMatchObject({ datos: 'vacio', decide: null });
  });

  test.each([
    [{ datos: 'simulada' }, 'decide: debe ser persona o simulacion'],
    [{ datos: 'simulada', decide: 'nadie' }, 'decide: debe ser persona o simulacion'],
    [
      { datos: 'simulada', decide: 'persona', inicio: time('06:00') },
      'inicio: no se indica con la jornada de ejemplo ni en un turno simulado',
    ],
    [{ datos: 'oficial', decide: 'persona' }, 'decide: solo se indica en un turno simulado'],
    [
      { datos: 'vacio', inicio: time('06:00'), decide: 'simulacion' },
      'decide: solo se indica en un turno simulado',
    ],
  ])('%j dice qué corregir', (request, detail) => {
    const { app } = startService();
    expect(() => app.createTurn(request)).toThrow(
      expect.objectContaining({ code: 'solicitud_invalida', details: [detail] }),
    );
    expect(app.activeTurns()).toBe(0);
  });

  test('si no se puede guardar su comienzo, no queda un turno a medias', () => {
    const service = startService();
    service.store.appendReceipt = () => {
      throw new Error('Disco lleno.');
    };
    const request = { datos: 'simulada', decide: 'persona' } satisfies CreateTurnRequest;
    expect(() => service.app.createTurn(request)).toThrow('Disco lleno.');
    expect(service.app.activeTurns()).toBe(0);
    expect(service.store.turns()).toEqual([]);
  });
});

describe('lo que llega', () => {
  test('trae las llegadas y los triages de la jornada, sin repetidos ni rechazos', () => {
    const turn = simulatedTurn('persona');
    turn.advanceTo('18:00');
    const { board } = turn;
    const arrived = received(turn).filter(({ kind }) => kind === 'arrival' || kind === 'triage');
    expect(arrived).toHaveLength(204);
    expect(new Set(arrived.map(({ id }) => id)).size).toBe(204);
    expect(arrived.every(({ id }) => id.startsWith('SIM-E-EV-'))).toBe(true);
    expect(board().reloj.eventos_por_reproducir).toBe(0);
    expect(board().eventos_recientes.every(({ origen }) => origen === 'simulacion')).toBe(true);
    expect(turn.app.metrics(turn.turnId).eventos).toMatchObject({ duplicados: 0, rechazados: 0 });
  });

  test('otro sistema puede enviar, y la respuesta le dice que el turno es simulado', async () => {
    const { app, turnId, send, timers, store } = simulatedTurn('persona');
    const [first] = send(arrival('EXTERNO', '09:50', 'X'));
    expect(first).toMatchObject({ resultado: 'aceptado', turno_simulado: true });
    const batch = app.receiveBatch(turnId, JSON.stringify(triage('EXTERNO-T', '09:55', 3, 'X')));
    await timers.advance(0);
    expect(await batch).toMatchObject({ aceptados: 1, turno_simulado: true });
    // Es un aviso para quien envía, no parte de lo que se guardó.
    expect(JSON.stringify(store.receipts(turnId))).not.toContain('turno_simulado');
  });

  test('un código de la simulación enviado desde afuera se rechaza', () => {
    const { send } = simulatedTurn('persona');
    expect(errorCode(() => send(arrival('SIM-S-1', '09:50', 'X')))).toBe('solicitud_invalida');
  });

  test('quien trajo la simulación se corrige solo donde dice el mensaje', () => {
    const { board, classify } = simulatedTurn('persona');
    const person = board().cola[0]?.paciente_id ?? '';
    const corrige = received(simulatedTurn('persona')).find(
      ({ kind, patientId }) => kind === 'triage' && patientId === person,
    )?.id;
    expect(() => classify(1, { corrige }, person)).toThrow(
      `No se corrigió nada: ese registro de ${person} es de la jornada o de la simulación. Aquí se corrige solo lo que registraste en este tablero; si empeoró, usa Cambiar categoría.`,
    );
  });
});

test('un evento adelantado deja lo mismo que avanzar hasta su hora y enviarlo después', () => {
  const event = arrival('ADELANTADO', '12:00', 'X');
  const sent = simulatedTurn('persona');
  sent.send(event);
  const advanced = simulatedTurn('persona');
  advanced.advanceTo('12:00');
  advanced.send(event);
  expect(sent.board().alertas.length).toBeGreaterThan(0);
  expect(sent.log()).toEqual(advanced.log());
  expect(sent.board()).toEqual({ ...advanced.board(), version: expect.any(Number) });
});

test('ningún otro turno recibe algo de la simulación', async () => {
  const day = officialTurn();
  day.advanceTo('2026-12-17T06:00');
  const empty = emptyTurn();
  empty.send(...waiting('P', '07:00'));
  empty.advanceTo('2026-12-17T06:00');
  const live = startService();
  const request = { datos: 'en_vivo', inicio: time('06:00') } satisfies CreateTurnRequest;
  const turnId = live.app.createTurn(request).turno.turno_id;
  live.app.receiveBatch(turnId, '');
  live.app.registerArrival(turnId, 'P', {});
  await live.timers.advance(600 * MINUTE);

  for (const turn of [day, empty, { ...live, turnId }]) {
    const events = received(turn);
    expect(events.length).toBeGreaterThan(0);
    expect(events.filter(({ id }) => id.startsWith('SIM-'))).toEqual([]);
    expect(turn.app.board(turn.turnId).turno.decide).toBeNull();
  }
  expect(day.send(arrival('X', '09:50', 'X'))[0]).not.toHaveProperty('turno_simulado');
});
