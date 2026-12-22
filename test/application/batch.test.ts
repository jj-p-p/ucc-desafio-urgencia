import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/application/limits.ts';
import type { IncomingEvent } from '../../src/contract.ts';
import { FakeTimers } from '../support/fake-timers.ts';
import { officialEvents, readFixture } from '../support/fixtures.ts';
import {
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  faultyStore,
  officialTurn,
  triage,
  waiting,
} from './support.ts';

const toLines = (events: IncomingEvent[]) =>
  events.map((event) => JSON.stringify(event)).join('\n');

const timeOf = (minute: number) => new Date(minute * 60_000).toISOString().slice(0, 16);

/** Llegadas de personas distintas, una por minuto. */
function arrivals(count: number, start = '2026-12-16T06:00'): IncomingEvent[] {
  const first = Date.parse(`${start}Z`) / 60_000;
  return Array.from({ length: count }, (_, index) =>
    arrival(`X-${index}`, timeOf(first + index), `P${index}`),
  );
}

/** Fuera de la ventana también ocupan lugar en el turno, y rehacer la proyección cuesta poco. */
const outsideWindow = (count: number) => arrivals(count, '2027-01-01T00:00');

/** Recibe el lote completo sin que pase el tiempo del turno. */
async function sendBatch(turn: ReturnType<typeof emptyTurn>, text: string) {
  const receipt = turn.app.receiveBatch(turn.turnId, text);
  await turn.timers.advance(0);
  return receipt;
}

test('resuelve cada línea por separado y numera las que no se leen', async () => {
  const turn = emptyTurn();
  const text = [
    `\uFEFF${JSON.stringify(arrival('L', '07:00'))}`,
    '',
    '{ roto',
    JSON.stringify({ paciente_id: 'P', tipo: 'alta', fecha_hora: '07:00' }),
    JSON.stringify(arrival('L', '07:00')),
    JSON.stringify(triage('T', '07:05', 3, 'Q')),
    '',
  ].join('\r\n');
  const receipt = await sendBatch(turn, text);
  expect(receipt).toMatchObject({
    recibidos: 5,
    aceptados: 1,
    duplicados: 1,
    rechazados: 1,
    invalidos: [{ linea: 3, mensaje: 'no es JSON válido' }, { linea: 4 }],
    sin_procesar: null,
  });
  // Dos problemas en la misma línea se leen por separado.
  expect(receipt.invalidos[1]?.mensaje).toMatch(/event_id.*; .*fecha_hora/);
  expect(receipt.resultados.map(({ event_id, resultado }) => [event_id, resultado])).toEqual([
    ['L', 'aceptado'],
    ['L', 'duplicado'],
    ['T', 'rechazado'],
  ]);
  expect(await sendBatch(turn, '\n \n')).toMatchObject({ recibidos: 0, sin_procesar: null });
});

test('da el mismo turno que enviar los eventos de a uno', async () => {
  const batch = emptyTurn();
  await sendBatch(batch, readFixture('eventos.jsonl'));
  const single = emptyTurn();
  single.send(...officialEvents());
  const { version: _, ...expected } = single.board();
  expect(batch.board()).toMatchObject(expected);
  expect(batch.log()).toEqual(single.log());
});

test('entre grupos de 50 líneas se atiende a los demás', async () => {
  const turn = emptyTurn();
  const receipt = turn.app.receiveBatch(turn.turnId, toLines(arrivals(120)));
  expect(turn.store.receipts(turn.turnId)).toHaveLength(50);
  turn.send(arrival('URGENTE', '07:00', 'X'));
  await turn.timers.advance(0);
  expect((await receipt).aceptados).toBe(120);
  expect(turn.store.receipts(turn.turnId)[50]?.event.id).toBe('URGENTE');
});

test('un grupo también termina a los 50 ms', async () => {
  /** Cada consulta del reloj demora 25 ms, como si guardar fuera lento. */
  class SlowTimers extends FakeTimers {
    #spent = 0;
    override now(): number {
      this.#spent += 25;
      return this.#spent;
    }
  }
  const turn = emptyTurn({ timers: new SlowTimers() });
  const receipt = turn.app.receiveBatch(turn.turnId, toLines(arrivals(10)));
  expect(turn.store.receipts(turn.turnId)).toHaveLength(2);
  await turn.timers.advance(0);
  expect((await receipt).aceptados).toBe(10);
});

describe('topes del turno', () => {
  test('caben 237 personas nuevas, y avisa con 400 registros libres o menos', async () => {
    const turn = emptyTurn();
    const records = () => turn.board().turno.registros;
    expect(records()).toEqual({ estado: 'con_lugar', quedan: 237 });
    const arrivals = Array.from({ length: 188 }, (_, n) => arrival(`L${n}`, '07:00', `P${n}`));
    await sendBatch(turn, toLines(arrivals.slice(0, 187)));
    expect(records()).toEqual({ estado: 'con_lugar', quedan: 50 });
    await sendBatch(turn, toLines(arrivals.slice(187)));
    expect(records()).toEqual({ estado: 'por_llenarse', quedan: 49 });
  });

  test('2.000 eventos distintos y ninguno más; un repetido todavía se admite', async () => {
    const turn = emptyTurn();
    const events = outsideWindow(LIMITS.maxEventsPerTurn + 3);
    const receipt = await sendBatch(turn, `\n${toLines(events)}`);
    expect(receipt.rechazados).toBe(LIMITS.maxEventsPerTurn);
    expect(receipt.sin_procesar).toMatchObject({
      desde_linea: LIMITS.maxEventsPerTurn + 2,
      cantidad: 3,
      mensaje: expect.stringMatching(
        /^No se registró la llegada de P2000\. Este turno llegó a su tope de registros/,
      ),
    });
    const [last, extra] = events.slice(LIMITS.maxEventsPerTurn - 1);
    if (!last || !extra) throw new Error('Faltan eventos.');
    expect(errorCode(() => turn.send(extra))).toBe('limite_del_turno');
    expect(turn.send(last)).toMatchObject([{ resultado: 'duplicado' }]);
  }, 30_000);

  test('6.000 recepciones, contando las repetidas: las últimas son de quien ya está', async () => {
    const turn = emptyTurn();
    const line = JSON.stringify(arrival('L', '07:00'));
    turn.send(arrival('L', '07:00'));
    const text = Array(LIMITS.maxReceiptsPerTurn).fill(line).join('\n');
    // Falta su triage, su paso, su salida y cuatro veces que podría empeorar.
    const free = LIMITS.maxReceiptsPerTurn - 1 - 7;
    expect(await sendBatch(turn, text)).toMatchObject({
      aceptados: 0,
      duplicados: free,
      sin_procesar: { desde_linea: free + 1, cantidad: 8 },
    });
    expect(errorCode(() => turn.send(arrival('L', '07:00')))).toBe('limite_del_turno');
    expect(errorCode(() => turn.clarify(['X']))).toBe('estado_no_permite');
    turn.send(triage('T', '07:05', 1), careStart('I', '07:10'), discharge('A', '07:20'));
    expect(turn.board().turno.registros).toEqual({ estado: 'sin_llegadas', quedan: 0 });
  }, 30_000);

  test('lo que llega de afuera no le quita lugar a la jornada pendiente', async () => {
    const turn = officialTurn();
    const receipt = await sendBatch(turn, toLines(outsideWindow(LIMITS.maxEventsPerTurn)));
    expect(receipt.rechazados).toBe(LIMITS.maxEventsPerTurn - officialEvents().length);
    expect(turn.advanceTo('19:00').reloj.eventos_por_reproducir).toBe(0);
  }, 30_000);

  test('la jornada pendiente también tiene su lugar entre las recepciones', async () => {
    const turn = officialTurn();
    const line = JSON.stringify(arrival('X', '06:00', 'X'));
    const text = Array(LIMITS.maxReceiptsPerTurn).fill(line).join('\n');
    // Más los 7 registros que puede necesitar X.
    const pending = officialEvents().length + 7;
    expect((await sendBatch(turn, text)).sin_procesar).toMatchObject({ cantidad: pending });
    expect(turn.advanceTo('19:00').reloj.eventos_por_reproducir).toBe(0);
    expect(turn.app.metrics(turn.turnId).eventos.recibidos).toBe(LIMITS.maxReceiptsPerTurn - 7);
  }, 30_000);

  test('la jornada ya entregada deja de reservar lugar', async () => {
    const turn = officialTurn();
    turn.advanceTo('19:00');
    const receipt = await sendBatch(turn, toLines(outsideWindow(LIMITS.maxEventsPerTurn)));
    const distinct = new Set(officialEvents().map(({ event_id }) => event_id)).size;
    // Ahora se guarda el lugar de las 64 personas que siguen en el turno.
    const { cola, en_atencion } = turn.board();
    const kept = cola.reduce((total, row) => total + 1 + row.categoria_triage, en_atencion.length);
    expect(receipt.rechazados).toBe(LIMITS.maxEventsPerTurn - distinct - kept);
  }, 30_000);
});

test('un lote con demasiadas líneas se rechaza entero, aunque ninguna sea válida', async () => {
  const { app, turnId, board } = emptyTurn();
  const version = board().version;
  const lines = Array.from({ length: LIMITS.maxBatchLines + 1 }, () => '1');
  await expect(app.receiveBatch(turnId, lines.join('\n'))).rejects.toMatchObject({
    code: 'cuerpo_demasiado_grande',
  });
  expect(board().version).toBe(version);
});

describe('un lote que no termina', () => {
  test('si el turno se elimina a mitad, avisa que ya no existe', async () => {
    const turn = emptyTurn();
    const receipt = turn.app.receiveBatch(turn.turnId, toLines(arrivals(120)));
    turn.app.removeTurn(turn.turnId);
    const failure = expect(receipt).rejects.toMatchObject({ code: 'turno_no_encontrado' });
    await turn.timers.advance(0);
    await failure;
    expect(turn.store.receipts(turn.turnId)).toEqual([]);
  });

  test('si el servicio se cierra a mitad, dice desde qué línea falta', async () => {
    const turn = emptyTurn();
    const receipt = turn.app.receiveBatch(turn.turnId, toLines(arrivals(120)));
    let isClosed = false;
    const closed = turn.app.close().then(() => {
      isClosed = true;
    });
    // Después de cerrar se cierra la base: el lote tiene que haber terminado antes.
    await new Promise(setImmediate);
    expect(isClosed).toBe(false);
    await turn.timers.advance(0);
    await closed;
    expect(await receipt).toMatchObject({
      aceptados: 50,
      sin_procesar: {
        desde_linea: 51,
        cantidad: 70,
        mensaje: 'La aplicación se está cerrando. Intenta otra vez en unos minutos.',
      },
    });
    expect(turn.store.receipts(turn.turnId)).toHaveLength(50);
  });

  test('si un grupo no se puede guardar, quedan solo los anteriores y se puede reenviar', async () => {
    const faulty = faultyStore();
    const turn = emptyTurn({ store: faulty.store });
    const text = toLines(arrivals(80));
    const receipt = turn.app.receiveBatch(turn.turnId, text);
    faulty.fail('appendLog');
    const failure = expect(receipt).rejects.toThrow('Disco lleno.');
    await turn.timers.advance(0);
    await failure;
    faulty.fail(null);
    expect(turn.board().resumen.sin_triage).toBe(50);
    expect(await sendBatch(turn, text)).toMatchObject({ aceptados: 30, duplicados: 50 });
  });

  test('un turno que no existe se avisa antes de leer', async () => {
    const { app } = emptyTurn();
    await expect(app.receiveBatch('otro', toLines(waiting('P', '07:00')))).rejects.toMatchObject({
      code: 'turno_no_encontrado',
    });
  });
});
