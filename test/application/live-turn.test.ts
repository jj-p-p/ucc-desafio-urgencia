import { describe, expect, test } from 'vitest';
import type { CreateTurnRequest } from '../../src/contract.ts';
import {
  arrival,
  errorCode,
  HOUR,
  MINUTE,
  patients,
  shortcuts,
  startService,
  time,
  waiting,
} from './support.ts';

function liveTurn(datos: CreateTurnRequest['datos'] = 'en_vivo') {
  const service = startService();
  const turnId = service.app.createTurn({ datos, inicio: time('06:00') }).turno.turno_id;
  return { ...service, turnId, ...shortcuts(service, turnId) };
}

describe('turno en vivo', () => {
  test('exige la hora de inicio y parte en marcha a la hora real', async () => {
    const { app, board, timers } = liveTurn();
    expect(errorCode(() => app.createTurn({ datos: 'en_vivo' }))).toBe('solicitud_invalida');
    expect(board().turno.datos).toBe('en_vivo');
    expect(board().reloj).toMatchObject({
      hora: time('06:00'),
      velocidad: 'real',
      estado: 'en_marcha',
    });
    await timers.advance(3 * MINUTE);
    expect(board().reloj.hora).toBe(time('06:03'));
  });

  test('admite hasta 5 minutos de adelanto; más, no lo guarda y el código sirve corregido', async () => {
    const { send, board, log, timers } = liveTurn();
    await timers.advance(64 * MINUTE);
    expect(board().reloj.hora).toBe(time('07:04'));
    expect(() => send(arrival('L', '18:04'))).toThrow(
      'No se registró la llegada de P: la hora enviada, 18:04, es posterior a la del turno, 07:04. Corrige la hora y envíalo otra vez.',
    );
    expect(errorCode(() => send(arrival('L', '07:10')))).toBe('solicitud_invalida');
    expect(board().reloj.hora).toBe(time('07:04'));
    expect(board().esperando_triage).toEqual([]);
    expect(board().eventos_recientes).toEqual([]);
    expect(log().at(-1)).toMatchObject({
      tipo: 'reloj',
      paciente_id: 'P',
      detalle: expect.stringMatching(/^L: No se registró la llegada de P/),
    });
    expect(send(arrival('L', '07:09'))).toMatchObject([{ resultado: 'aceptado' }]);
  });

  test('varios eventos seguidos no corren el límite', async () => {
    const { send, board, timers } = liveTurn();
    expect(send(arrival('A', '06:05', 'A'))).toMatchObject([{ resultado: 'aceptado' }]);
    expect(board().reloj.hora).toBe(time('06:05'));
    expect(errorCode(() => send(arrival('B', '06:06', 'B')))).toBe('solicitud_invalida');
    await timers.advance(MINUTE);
    expect(send(arrival('B', '06:06', 'B'))).toMatchObject([{ resultado: 'aceptado' }]);
  });

  test('en un lote, la línea adelantada es inválida y las demás se registran', async () => {
    const { app, turnId, timers, board } = liveTurn();
    const lines = [arrival('F', '12:00', 'F'), ...waiting('P', '06:00')];
    const batch = app.receiveBatch(turnId, lines.map((line) => JSON.stringify(line)).join('\n'));
    await timers.advance(0);
    expect(await batch).toMatchObject({
      aceptados: 2,
      invalidos: [{ linea: 1, mensaje: expect.stringMatching(/^No se registró la llegada de F/) }],
      sin_procesar: null,
    });
    expect(patients(board())).toEqual(['P']);
    expect(board().reloj.hora).toBe(time('06:00'));
  });

  test('nadie lo pausa, lo adelanta ni cambia su ritmo', async () => {
    const { app, turnId, board, timers } = liveTurn();
    await timers.advance(30_000);
    const { version } = board();
    for (const command of [
      { accion: 'pausar' },
      { accion: 'avanzar', hasta: time('07:00') },
      { accion: 'reproducir', velocidad: 5 },
    ]) {
      expect(() => app.controlClock(turnId, command)).toThrow(
        'Este turno sigue la hora real: no se puede adelantar ni cambiar su ritmo.',
      );
    }
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 'real' });
    expect(board().version).toBe(version);
    await timers.advance(30_000);
    expect(board().reloj.hora).toBe(time('06:01'));
  });

  test('un evento adelantado no corre la hora real: el reloj la espera', async () => {
    const { send, board, timers } = liveTurn();
    send(arrival('A', '06:05', 'A'));
    expect(board().reloj.hora).toBe(time('06:05'));
    await timers.advance(5 * MINUTE);
    expect(board().reloj.hora).toBe(time('06:05'));
    await timers.advance(MINUTE);
    expect(board().reloj.hora).toBe(time('06:06'));
  });

  test('si atrasan la hora del equipo sigue avanzando, y al corregirla vuelve a la real', async () => {
    const { board, timers, shiftWallClock, arrive } = liveTurn();
    // Con alguien en el turno, el salto de 3 horas no lo vence.
    arrive();
    await timers.advance(10 * MINUTE);
    shiftWallClock(-3 * HOUR);
    await timers.advance(10 * MINUTE);
    // Pierde el minuto en que se nota.
    expect(board().reloj.hora).toBe(time('06:19'));
    shiftWallClock(3 * HOUR);
    await timers.advance(MINUTE);
    expect(board().reloj.hora).toBe(time('06:21'));
  });

  test('un turno vacío sigue aceptando horas adelantadas', () => {
    const { send, board } = liveTurn('vacio');
    expect(send(arrival('L', '12:00'))).toMatchObject([{ resultado: 'aceptado' }]);
    expect(board().reloj.hora).toBe(time('12:00'));
  });
});
