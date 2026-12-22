import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { RecentEvent } from '../../src/contract.ts';
import { acceptanceExamples, officialEvents, readFixture } from '../support/fixtures.ts';
import type { Turn } from './client.ts';
import { at, expectedColumns, inForce, openService, pausedTurn } from './support.ts';

const { criterios_1_y_2: morning, dia_completo: fullDay } = acceptanceExamples();
const day = officialEvents();
const LAST_EVENT = at('18:37');

const hoursOf = (log: Awaited<ReturnType<Turn['log']>>, ...types: string[]) =>
  inForce(log)
    .filter(({ tipo }) => types.includes(tipo))
    .map(({ hora }) => hora)
    .sort();

/** Lo que debe verse con la jornada completa, haya llegado como haya llegado. */
async function expectOfficialDay(turn: Turn): Promise<void> {
  const atMorning = await turn.queue(morning.corte);
  const people = morning.cola_esperada.map(({ paciente_id }) => paciente_id);
  expect(
    atMorning.cola
      .filter(({ paciente_id }) => people.includes(paciente_id))
      .map((row) => ({ ...expectedColumns(row), motivo: row.motivo })),
  ).toEqual(morning.cola_esperada);

  const atNoon = await turn.queue(fullDay.corte);
  expect(atNoon.corte).toBe(fullDay.corte);
  expect(atNoon.cola.map(expectedColumns)).toEqual(fullDay.cola_esperada);

  expect((await turn.metrics()).eventos).toMatchObject({
    recibidos: 311,
    aceptados: 298,
    duplicados: 9,
    rechazados: 4,
    en_conflicto: 0,
  });
  const board = await turn.board();
  expect(board.reloj.hora).toBe(LAST_EVENT);
  expect(board.resumen).toMatchObject({ esperando: 46, en_atencion: 18 });
  expect(board.cola).toHaveLength(46);

  const log = await turn.log();
  const rejected = day.filter(({ event_id }) => fullDay.rechazados.includes(event_id));
  expect(hoursOf(log, 'evento_rechazado')).toEqual(rejected.map(({ fecha_hora }) => fecha_hora));
  expect(hoursOf(log, 'saturacion', 'saturacion_sin_aviso')).toEqual(
    fullDay.alertas_saturacion_a_lo_largo_del_dia,
  );
}

/** Con los eventos en orden, cada hora de saturación es también un aviso. */
async function expectEverySaturationAnnounced(turn: Turn): Promise<void> {
  expect(fullDay.alertas_saturacion_a_lo_largo_del_dia).toHaveLength(11);
  expect(hoursOf(await turn.log(), 'saturacion')).toEqual(
    fullDay.alertas_saturacion_a_lo_largo_del_dia,
  );
  expect((await turn.metrics()).alertas_saturacion).toBe(11);
}

describe('jornada completa', () => {
  test('reproducida por el reloj del turno', async () => {
    const client = await openService();
    const turn = await client.createTurn({ datos: 'oficial' });
    expect((await turn.board()).reloj).toMatchObject({
      hora: at('06:00'),
      estado: 'en_pausa',
      eventos_por_reproducir: 311,
    });

    // El tablero solo trae los 50 últimos: se avanza de a una hora para verlos todos.
    const received: RecentEvent[] = [];
    for (const hour of ['07', '08', '09', '10', '11', '12']) {
      await turn.controlClock({ accion: 'avanzar', hasta: at(`${hour}:00`) });
      const { eventos_recientes } = await turn.board();
      const { recibidos } = (await turn.metrics()).eventos;
      const fresh = recibidos - received.length;
      expect(fresh).toBeLessThanOrEqual(eventos_recientes.length);
      received.push(...eventos_recientes.slice(0, fresh).reverse());
    }
    expect(received.map(({ evento }) => evento)).toEqual(
      day.slice(0, fullDay.eventos_hasta_el_corte),
    );
    const withResult = (wanted: string) =>
      received.filter(({ resultado }) => resultado === wanted).map(({ event_id }) => event_id);
    expect(withResult('duplicado')).toHaveLength(fullDay.duplicados_ignorados);
    expect(withResult('rechazado')).toEqual(fullDay.rechazados);
    expect(withResult('aceptado')).toHaveLength(152);

    const atNoon = await turn.board();
    expect(atNoon.reloj).toMatchObject({ hora: fullDay.corte, eventos_por_reproducir: 150 });
    expect(atNoon.cola.map(expectedColumns)).toEqual(fullDay.cola_esperada);

    await turn.controlClock({ accion: 'avanzar', hasta: LAST_EVENT });
    await expectOfficialDay(turn);
    await expectEverySaturationAnnounced(turn);
  }, 30_000);

  test('enviada de a un evento, como lo haría el sistema de triage', async () => {
    const turn = await pausedTurn(await openService());
    const statuses: number[] = [];
    const rejected: string[] = [];
    for (const event of day) {
      const { status, body } = await turn.send(event);
      statuses.push(status);
      if (status === 409) rejected.push(body.event_id);
    }
    expect(Object.groupBy(statuses, String)).toMatchObject({
      201: { length: 298 },
      200: { length: 9 },
      409: { length: 4 },
    });
    expect(rejected).toEqual(fullDay.rechazados);
    await expectOfficialDay(turn);
    await expectEverySaturationAnnounced(turn);
  }, 30_000);

  test('cargada como lote en un turno vacío', async () => {
    const turn = await pausedTurn(await openService());
    const receipt = await turn.sendBatch(readFixture('eventos.jsonl'));
    expect(receipt).toMatchObject({
      recibidos: 311,
      aceptados: 298,
      duplicados: 9,
      rechazados: 4,
      invalidos: [],
      sin_procesar: null,
    });
    expect(receipt.resultados.map(({ event_id }) => event_id)).toEqual(
      day.map(({ event_id }) => event_id),
    );
    expect(
      receipt.resultados
        .filter(({ resultado }) => resultado === 'rechazado')
        .map(({ event_id }) => event_id),
    ).toEqual(fullDay.rechazados);
    await expectOfficialDay(turn);
    await expectEverySaturationAnnounced(turn);
  }, 30_000);

  test.each([1, 2, 3])(
    'cargada como lote en desorden, barajado %i',
    async (shuffle) => {
      const shuffled = day
        .map((event, index) => ({
          line: JSON.stringify(event),
          luck: createHash('sha256').update(`${shuffle}:${index}`).digest('hex'),
        }))
        .sort((a, b) => (a.luck < b.luck ? -1 : 1))
        .map(({ line }) => line);
      const turn = await pausedTurn(await openService());
      const receipt = await turn.sendBatch(shuffled.join('\n'));
      expect(receipt).toMatchObject({
        recibidos: 311,
        duplicados: 9,
        invalidos: [],
        sin_procesar: null,
      });
      expect(receipt.resultados.some(({ atrasado }) => atrasado)).toBe(true);
      await expectOfficialDay(turn);
    },
    30_000,
  );
});
