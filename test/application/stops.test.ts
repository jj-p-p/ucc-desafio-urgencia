import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { LIMITS } from '../../src/application/limits.ts';
import { arrival, careStart, patients, simulatedTurn, time, waiting } from './support.ts';

/** Con los topes reales, llegar al borde toma varios segundos. La simulación usa unos 400. */
vi.mock('../../src/application/limits.ts', async (load) => {
  const { LIMITS: real, ...rest } = await load<typeof import('../../src/application/limits.ts')>();
  return { ...rest, LIMITS: { ...real, maxEventsPerTurn: 600, maxReceiptsPerTurn: 1_800 } };
});

type Turn = ReturnType<typeof simulatedTurn>;

/** Reproduce hasta que pasen `minutes` del turno, con una pantalla abierta. */
async function play({ app, turnId, timers }: Turn, minutes: number, speed: 0.5 | 1 | 5 = 5) {
  app.controlClock(turnId, { accion: 'reproducir', velocidad: speed });
  const leave = app.subscribe(turnId, { board() {}, ended() {} });
  await timers.advance((minutes / speed) * 1_000);
  leave();
}

const clockNotes = (turn: Turn) =>
  turn
    .log()
    .filter(({ tipo }) => tipo === 'reloj')
    .map(({ detalle }) => detalle);

describe('«Tú decides» y nadie pasa a nadie', () => {
  test.each([0.5, 1, 5] as const)('se detiene a las 10:20, a %d min por segundo', async (speed) => {
    const turn = simulatedTurn('persona');
    expect(turn.board().reloj.aviso).toBeNull();
    await play(turn, 90, speed);
    expect(turn.board().reloj).toMatchObject({
      hora: time('10:20'),
      estado: 'en_pausa',
      aviso: 'sin_pasos',
    });
    expect(clockNotes(turn).at(-1)).toBe('Reloj en pausa: hace 1 h que nadie pasa a un box.');
    expect(turn.restart().app.board(turn.turnId).reloj.aviso).toBe('sin_pasos');
  });

  test('al reproducir otra vez cuenta otra hora desde ahí', async () => {
    const turn = simulatedTurn('persona');
    await play(turn, 90);
    await play(turn, 40);
    expect(turn.board().reloj).toMatchObject({
      hora: time('11:00'),
      estado: 'en_marcha',
      aviso: null,
    });
    await turn.timers.advance(60_000);
    expect(turn.board().reloj).toMatchObject({ hora: time('11:20'), aviso: 'sin_pasos' });
  });

  test('desde el último paso, también si la reproducción empezó antes', async () => {
    const turn = simulatedTurn('persona');
    await play(turn, 30);
    const [next = ''] = patients(turn.board());
    turn.passTo('BOX-3', {}, next);
    await play(turn, 0);
    await turn.timers.advance(60_000);
    expect(turn.board().reloj.hora).toBe(time('10:50'));
  });

  test('un paso con la hora ya en marcha también cuenta', async () => {
    const turn = simulatedTurn('persona');
    turn.app.controlClock(turn.turnId, { accion: 'reproducir', velocidad: 5 });
    turn.app.subscribe(turn.turnId, { board() {}, ended() {} });
    await turn.timers.advance(8_000);
    const [next = ''] = patients(turn.board());
    turn.passTo('BOX-3', {}, next);
    await turn.timers.advance(60_000);
    expect(turn.board().reloj.hora).toBe(time('11:00'));
  });

  test('avanzar a una hora no se detiene, y después lo dice', () => {
    const turn = simulatedTurn('persona');
    turn.advanceTo('14:00');
    expect(turn.board().reloj).toMatchObject({ hora: time('14:00'), aviso: 'sin_pasos' });
  });

  test('sin nadie en la cola, o sin un box donde pasar, el reloj sigue', async () => {
    const [first] = simulatedTurn('persona').store.receipts('turno-1-1');
    if (!first) throw new Error('La simulación no trajo a nadie.');
    const empty = simulatedTurn('persona', { officialEvents: [first.event] });
    await play(empty, 90);
    expect(empty.board().reloj).toMatchObject({ hora: time('10:50'), aviso: null });

    const full = simulatedTurn('persona', { officialEvents: [first.event] });
    for (let box = 1; box <= 7; box++) {
      full.send(
        ...waiting(`D${box}`, '09:50', 1),
        careStart(`I${box}`, '09:59', `D${box}`, `BOX-${box}`),
      );
    }
    full.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-8' } });
    full.send(...waiting('P', '10:00', 3), ...waiting('Q', '10:00', 4));
    full.app.requestBox(full.turnId, 'P');
    await play(full, 65);
    // El octavo espera a P: no hay uno para Q.
    expect(full.board().reloj).toMatchObject({ hora: time('11:05'), estado: 'en_marcha' });
  });

  test('con «La simulación decide» no se detiene', async () => {
    const turn = simulatedTurn('simulacion');
    turn.advanceTo('23:00');
    await play(turn, 90);
    turn.app.controlClock(turn.turnId, { accion: 'pausar' });
    expect(turn.board().reloj).toMatchObject({ hora: '2026-12-17T00:30', aviso: null });
  });

  test('al llegar al fin del turno manda el fin', () => {
    const turn = simulatedTurn('persona');
    turn.advanceTo('2026-12-17T06:00');
    expect(turn.board().reloj.aviso).toBeNull();
  });
});

describe('cerca del tope de registros', () => {
  /** Ocupa recepciones sin sumar a nadie. */
  async function fill(turn: Turn, count: number) {
    const events = Array.from({ length: count }, (_, index) =>
      JSON.stringify(arrival(`RELLENO-${index}`, '2027-01-01T00:00', 'RELLENO')),
    );
    const receipt = turn.app.receiveBatch(turn.turnId, events.join('\n'));
    await turn.timers.advance(0);
    return receipt;
  }

  test('no llega nadie más, y quienes están siguen pasando y saliendo', async () => {
    const turn = simulatedTurn('simulacion');
    const { sin_procesar } = await fill(turn, LIMITS.maxEventsPerTurn);
    expect(sin_procesar).not.toBeNull();
    expect(turn.board().turno.registros.estado).toBe('sin_llegadas');
    const arrivals = ({ store, turnId }: Turn) =>
      store
        .receipts(turnId)
        .filter(({ event }) => event.kind === 'arrival' && event.id.startsWith('SIM-')).length;
    const roomy = simulatedTurn('simulacion');
    const before = arrivals(turn);
    expect(arrivals(roomy)).toBe(before);
    for (const { advanceTo } of [turn, roomy]) advanceTo('10:30');
    expect(arrivals(roomy)).toBeGreaterThan(before);
    expect(arrivals(turn)).toBe(before);
    // Cuando salen algunas vuelve a haber lugar para otras.
    for (const { advanceTo } of [turn, roomy]) advanceTo('23:00');
    expect(arrivals(turn)).toBeLessThan(arrivals(roomy));
    expect(turn.board()).toMatchObject({
      cola: [],
      esperando_triage: [],
      en_atencion: [],
      reloj: { hora: time('23:00'), aviso: null },
    });
  });

  test('si una salida no cabe, el reloj se queda en ese minuto y lo dice', async () => {
    const turn = simulatedTurn('persona');
    const used = turn.store.receipts(turn.turnId).length;
    const limits: { maxReceiptsPerTurn: number } = LIMITS;
    const { maxReceiptsPerTurn } = limits;
    onTestFinished(() => {
      limits.maxReceiptsPerTurn = maxReceiptsPerTurn;
    });
    const free = simulatedTurn('persona');
    free.advanceTo('12:00');
    const exit = free.store
      .receipts(free.turnId)
      .find(({ sequence, event }) => sequence > used && event.id.startsWith('SIM-S-'));

    limits.maxReceiptsPerTurn = used;
    turn.advanceTo('12:00');
    const stopped = turn.board();
    expect(stopped).toMatchObject({
      reloj: { estado: 'en_pausa', aviso: 'tope_de_eventos' },
      turno: { registros: { estado: 'lleno' } },
    });
    expect(turn.store.turns()[0]?.clock).toBe(exit?.turnClock);
    expect(stopped.en_atencion.map(({ paciente_id }) => paciente_id)).toContain(
      exit?.event.patientId,
    );

    await play(turn, 5);
    expect(turn.board().reloj).toEqual({ ...stopped.reloj, velocidad: 5 });
    expect(clockNotes(turn).at(-1)).toBe(
      'Reloj en pausa: el turno llegó a su tope de registros y la simulación no puede seguir.',
    );

    limits.maxReceiptsPerTurn = maxReceiptsPerTurn;
    turn.advanceTo('12:00');
    expect(turn.board().reloj).toMatchObject({ hora: time('12:00') });
    expect(turn.board().en_atencion.map(({ paciente_id }) => paciente_id)).not.toContain(
      exit?.event.patientId,
    );
  });
});
