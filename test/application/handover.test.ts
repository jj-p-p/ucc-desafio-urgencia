import { describe, expect, test } from 'vitest';
import {
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  MINUTE,
  officialTurn,
  time,
  triage,
  waiting,
} from './support.ts';

type Turn = ReturnType<typeof emptyTurn>;

const handover = ({ app, turnId }: Pick<Turn, 'app' | 'turnId'>, since?: string) =>
  app.handover(turnId, since && time(since));

describe('la cuenta del relevo', () => {
  test('en ocho cortes de la jornada, la cola de antes más los triages menos los pasos es la de ahora', () => {
    const turn = officialTurn();
    const cuts = ['06:00', '07:30', '09:00', '10:30', '12:00', '13:30', '15:00', '17:00', '18:37'];
    for (const [index, hour] of cuts.entries()) {
      turn.advanceTo(hour);
      if (index === 2) {
        turn.send(...waiting('ANULADA', '08:50'));
        turn.undo(
          turn.passTo('BOX-9', { hora: time('08:55') }, 'ANULADA').response.evento_anulable,
        );
        turn.arrive('EQUIVOCADA', { hora: time('08:40') });
        turn.undo(turn.app.patient(turn.turnId, 'EQUIVOCADA').evento_anulable);
      }
      if (index === 3) {
        turn.arrive('CORREGIDA');
        turn.classify(2, {}, 'CORREGIDA');
        const corrige = turn.app.patient(turn.turnId, 'CORREGIDA').evento_anulable;
        turn.classify(4, { corrige }, 'CORREGIDA');
      }
      const since = cuts[index - 1];
      if (since === undefined) continue;
      const { cola, excedidos, triages, pasos_a_box, llegadas, desde, hora } = handover(
        turn,
        since,
      );
      expect([desde, hora]).toEqual([time(since), time(hour)]);
      expect(cola.antes + triages - pasos_a_box).toBe(cola.ahora);
      const rows = (cut: string) => turn.app.queue(turn.turnId, time(cut)).cola;
      const overdue = (cut: string) => rows(cut).filter(({ excedido_min }) => excedido_min > 0);
      expect(cola).toEqual({ antes: rows(since).length, ahora: rows(hour).length });
      expect(excedidos).toEqual({ antes: overdue(since).length, ahora: overdue(hour).length });
      expect(llegadas).toBeGreaterThan(0);
    }
    expect(handover(turn, '06:00')).toMatchObject({
      excedidos: { antes: 0 },
      anulaciones: 2,
      llegadas_anuladas: [{ paciente_id: 'EQUIVOCADA', hora: time('08:40') }],
      correcciones: { total: 1, bajaron: 1 },
    });
  });

  test('cuenta lo de después de esa hora, hasta la del turno', () => {
    const turn = emptyTurn();
    turn.send(...waiting('ANTES', '08:00'), arrival('L', '08:01'), triage('T', '08:02', 3));
    turn.send(careStart('I', '08:03'), discharge('A', '09:00'));
    turn.advanceTo('09:30');
    expect(handover(turn, '08:00')).toEqual({
      desde: time('08:00'),
      hora: time('09:30'),
      cola: { antes: 1, ahora: 1 },
      excedidos: { antes: 0, ahora: 1 },
      llegadas: 1,
      triages: 1,
      pasos_a_box: 1,
      salidas: 1,
      salidas_por_confirmar: { total: 0, atrasadas: 0 },
      anulaciones: 0,
      llegadas_anuladas: [],
      correcciones: { total: 0, bajaron: 0 },
      camas_sin_respuesta: [],
    });
    expect(handover(turn, '08:59')).toMatchObject({ llegadas: 0, pasos_a_box: 0, salidas: 1 });
    expect(handover(turn, '09:00').salidas).toBe(0);
  });

  test('lo que se registra atrasado cuenta en su hora', () => {
    const turn = emptyTurn();
    turn.advanceTo('12:00');
    turn.send(...waiting('P', '08:00'));
    expect(handover(turn, '07:00').llegadas).toBe(1);
    expect(handover(turn, '11:00')).toMatchObject({ llegadas: 0, cola: { antes: 1, ahora: 1 } });
  });

  test('una anulación cuenta cuando se hizo; una corrección va aparte, y solo a veces baja', () => {
    const turn = emptyTurn();
    turn.arrive('P', { hora: time('06:00') });
    turn.classify(4, { hora: time('06:00') });
    turn.advanceTo('09:00');
    const last = () => turn.app.patient(turn.turnId, 'P').evento_anulable;
    turn.classify(2, { corrige: last() });
    turn.classify(3, { corrige: last() });
    expect(handover(turn, '08:59')).toMatchObject({
      anulaciones: 0,
      correcciones: { total: 2, bajaron: 1 },
    });
    turn.undo(last());
    turn.advanceTo('09:30');
    expect(handover(turn, '08:59').anulaciones).toBe(1);
    expect(handover(turn, '09:00')).toMatchObject({
      anulaciones: 0,
      correcciones: { total: 0, bajaron: 0 },
    });
  });
});

describe('desde cuándo', () => {
  test('sin decirlo, tres horas atrás o el inicio del turno', () => {
    const turn = emptyTurn();
    turn.advanceTo('08:00');
    expect(handover(turn).desde).toBe(time('06:00'));
    turn.advanceTo('11:15');
    expect(handover(turn).desde).toBe(time('08:15'));
  });

  test('una hora que todavía no llega se rechaza; la de ahora no', () => {
    const turn = emptyTurn();
    turn.advanceTo('08:00');
    expect(handover(turn, '08:00').hora).toBe(time('08:00'));
    expect(errorCode(() => handover(turn, '08:01'))).toBe('solicitud_invalida');
    expect(() => handover(turn, '08:01')).toThrow(
      'Esa hora todavía no llega. Elige una anterior a las 08:00.',
    );
    expect(errorCode(() => turn.app.handover(turn.turnId, 'ayer'))).toBe('solicitud_invalida');
  });
});

test('dice cuánto dejó de responder el sistema de camas, también tras un reinicio', async () => {
  const turn = emptyTurn();
  const { app, turnId, timers } = turn;
  turn.send(...waiting('P', '06:00'));
  app.controlSimulator(turnId, { caido: true });
  app.requestBox(turnId, 'P');
  await timers.advance(5 * MINUTE);
  const [down] = handover(turn).camas_sin_respuesta;
  expect(down).toEqual({ desde: expect.stringMatching(/T06:0[1-4]$/), hasta: null });

  app.controlSimulator(turnId, { caido: false });
  await timers.advance(5 * MINUTE);
  const [{ desde = '', hasta = '' } = {}] = handover(turn).camas_sin_respuesta;
  expect(desde).toBe(down?.desde);
  expect(hasta).toMatch(/T06:0[5-9]$/);
  expect(turn.restart().app.handover(turnId).camas_sin_respuesta).toEqual([{ desde, hasta }]);
  turn.advanceTo('08:00');
  expect(handover(turn, '07:00').camas_sin_respuesta).toEqual([]);
});
