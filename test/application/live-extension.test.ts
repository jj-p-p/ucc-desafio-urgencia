import { describe, expect, test } from 'vitest';
import {
  arrival,
  careStart,
  emptyTurn,
  errorCode,
  HOUR,
  MINUTE,
  type Service,
  shortcuts,
  startService,
  time,
  waiting,
} from './support.ts';

/** Turno en vivo desde las 06:00, con P (C3) en la cola y Q (C1) en atención. */
function liveTurn() {
  const service = startService();
  const turnId = service.app.createTurn({ datos: 'en_vivo', inicio: time('06:00') }).turno.turno_id;
  const turn = shortcuts(service, turnId);
  turn.send(
    ...waiting('P', '06:00'),
    ...waiting('Q', '06:00', 1),
    careStart('I', '06:00', 'Q', 'BOX-1'),
  );
  return { ...service, turnId, ...turn };
}

const clockEntries = ({ log }: Pick<ReturnType<typeof liveTurn>, 'log'>) =>
  log()
    .filter(({ tipo }) => tipo === 'reloj')
    .map(({ detalle }) => detalle);

/** Mantiene el turno en uso: si no, vence. */
async function pass(turn: ReturnType<typeof liveTurn>, ms: number) {
  turn.app.subscribe(turn.turnId, { board() {}, ended() {} });
  await turn.timers.advance(ms);
}

describe('un turno en vivo se extiende solo', () => {
  test('una hora antes del fin, y cruza las 24 horas sin detenerse', async () => {
    const turn = liveTurn();
    await pass(turn, 23 * HOUR - MINUTE);
    expect(turn.board().reloj.fin).toBe('2026-12-17T06:00');
    await turn.timers.advance(MINUTE);
    expect(turn.board().reloj).toMatchObject({
      hora: '2026-12-17T05:00',
      fin: '2026-12-17T18:00',
      salto: null,
    });
    await turn.timers.advance(12 * HOUR);
    expect(turn.board().reloj).toMatchObject({
      hora: '2026-12-17T17:00',
      fin: '2026-12-18T06:00',
      estado: 'en_marcha',
    });
    expect(clockEntries(turn)).toEqual([
      'El turno se extendió solo 12 horas, hasta las 18:00 del 17-12.',
      'El turno se extendió solo 12 horas, hasta las 06:00 del 18-12.',
    ]);
  });

  test('a mano no hace falta', () => {
    const { extend, board } = liveTurn();
    const { version } = board();
    expect(errorCode(() => extend())).toBe('estado_no_permite');
    expect(() => extend()).toThrow(
      'Este turno se extiende solo: no hace falta hacerlo. Por ahora llega hasta las 06:00 del 17-12.',
    );
    expect(board().version).toBe(version);
  });
});

describe('tras un hueco', () => {
  /** El control es el mismo turno sin cortes. */
  async function control(hours: number) {
    const turn = liveTurn();
    await pass(turn, hours * HOUR);
    return turn;
  }
  const back = (service: Service, turnId: string) => ({
    ...service,
    turnId,
    ...shortcuts(service, turnId),
  });

  test.each([
    [17, '2026-12-16T23:00', '2026-12-17T06:00', []],
    [
      30,
      '2026-12-17T12:00',
      '2026-12-17T18:00',
      ['El turno se extendió solo 12 horas, hasta las 18:00 del 17-12.'],
    ],
    [
      60,
      '2026-12-18T18:00',
      '2026-12-19T06:00',
      ['El turno se extendió solo, hasta las 06:00 del 19-12.'],
    ],
  ])('apagado %i horas vuelve a la hora real de una vez', async (hours, hora, fin, extensions) => {
    const before = liveTurn();
    const turn = back(before.restart(hours * HOUR), before.turnId);
    expect(turn.board().reloj).toMatchObject({
      hora,
      fin,
      estado: 'en_marcha',
      salto: { desde: time('06:00'), hasta: hora },
    });
    const [date, clock] = hora.split('T');
    const [, , day] = (date ?? '').split('-');
    const from = day === '16' ? '06:00' : '06:00 del 16-12';
    expect(clockEntries(turn)).toEqual([
      ...extensions,
      `La hora pasó de ${from} a ${clock}, la hora real. Las esperas cuentan ese tiempo.`,
    ]);

    const reference = await control(hours);
    expect(turn.board().cola).toEqual(reference.board().cola);
    const facts = ({ log }: typeof turn) =>
      log()
        .filter(({ tipo }) => tipo === 'escalamiento' || tipo === 'tiempo_excedido')
        .map(({ tipo, hora: at, paciente_id }) => [tipo, at, paciente_id]);
    expect(facts(turn)).toEqual(facts(reference));
    expect(facts(turn)).toHaveLength(2);

    // El aviso no sobrevive a otro reinicio; la bitácora, sí, y no se repite.
    const again = back(turn.restart(), turn.turnId);
    expect(again.board().reloj.salto).toBeNull();
    expect(clockEntries(again)).toEqual(clockEntries(turn));
  });

  test('de 40 minutos a mitad del turno lo dice; de 4, no', () => {
    const before = liveTurn();
    const short = back(before.restart(4 * MINUTE), before.turnId);
    expect(short.board().reloj).toMatchObject({ hora: time('06:04'), salto: null });
    const long = back(short.restart(40 * MINUTE), before.turnId);
    expect(long.board().reloj).toMatchObject({
      hora: time('06:44'),
      fin: '2026-12-17T06:00',
      salto: { desde: time('06:04'), hasta: time('06:44') },
    });
    expect(clockEntries(long)).toHaveLength(1);
  });

  test('con el equipo suspendido, lo primero que se registre ya lleva la hora real', () => {
    const turn = liveTurn();
    turn.shiftWallClock(30 * HOUR);
    expect(turn.send(arrival('L', '2026-12-17T12:03', 'R'))).toMatchObject([
      { resultado: 'aceptado' },
    ]);
    turn.shiftWallClock(5 * HOUR);
    turn.classify(2, {}, 'R');
    expect(turn.board().cola).toMatchObject([
      { paciente_id: 'P' },
      { paciente_id: 'R', hora_triage: '2026-12-17T17:00', espera_min: 0 },
    ]);
  });

  test('un turno que no es en vivo se detiene en su fin', () => {
    const before = emptyTurn();
    const { board, log } = back(before.restart(30 * HOUR), before.turnId);
    expect(board().reloj).toMatchObject({
      hora: '2026-12-17T06:00',
      fin: '2026-12-17T06:00',
      estado: 'en_pausa',
      salto: null,
    });
    expect(clockEntries({ log })).toHaveLength(1);
  });
});
