import { describe, expect, test } from 'vitest';
import { ApplicationError } from '../../src/application/errors.ts';
import { LIMITS } from '../../src/application/limits.ts';
import type { CategoryNumber, IncomingEvent } from '../../src/contract.ts';
import {
  arrival,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  patients,
  time,
  triage,
  waiting,
} from './support.ts';

type Turn = ReturnType<typeof emptyTurn>;

const PEOPLE = 237;
const FULL =
  'Este turno llegó a su tope de registros: aquí ya no se guarda nada más. La cola sigue a la vista. Registra en un turno nuevo lo que ocurra desde ahora.';
const noChanges = (patientId: string) =>
  `No se registró este cambio de ${patientId}: a este turno le quedan pocos registros, reservados para triage, pasos a box y salidas. Díselo al equipo: aquí no queda escrito.`;

const people = Array.from({ length: PEOPLE }, (_, index) => `P${index}`);
const forEveryone = (event: (patientId: string) => IncomingEvent) => people.map(event);

async function sendBatch(turn: Turn, events: IncomingEvent[]) {
  const text = events.map((event) => JSON.stringify(event)).join('\n');
  const receipt = turn.app.receiveBatch(turn.turnId, text);
  await turn.timers.advance(0);
  return receipt;
}

let fillers = 0;
/** Ocupa lugar sin sumar a nadie: su hora queda fuera del turno. */
const filler = () => {
  fillers += 1;
  return arrival(`RELLENO-${fillers}`, '2027-01-01T00:00', 'RELLENO');
};
const fill = (turn: Turn, count: number) => sendBatch(turn, Array.from({ length: count }, filler));

function messageOf(work: () => unknown): string | null {
  try {
    work();
  } catch (error) {
    if (error instanceof ApplicationError && error.code === 'limite_del_turno')
      return error.message;
    throw error;
  }
  return null;
}

const records = ({ board }: Turn) => board().turno.registros;

describe('lugar para las personas del turno', () => {
  test('entran 237, y a todas les alcanza para empeorar cuatro veces, pasar y salir', async () => {
    const turn = emptyTurn();
    const arrivals = await sendBatch(turn, [
      ...forEveryone((id) => arrival(`${id}-L`, '07:00', id)),
      arrival('OTRA-L', '07:00', 'OTRA'),
    ]);
    const refused =
      'No se registró la llegada de OTRA: este turno ya no puede guardar más llegadas. Regístrala en un turno nuevo, con su hora de llegada. El triage, el paso a box y la salida de quienes ya están se siguen registrando aquí.';
    expect(arrivals).toMatchObject({
      aceptados: PEOPLE,
      sin_procesar: { desde_linea: PEOPLE + 1, mensaje: refused },
    });
    expect(messageOf(() => turn.arrive('OTRA'))).toBe(refused);
    expect(records(turn)).toEqual({ estado: 'sin_llegadas', quedan: 0 });

    for (const category of [5, 4, 3, 2, 1] as CategoryNumber[]) {
      const minute = `07:0${6 - category}`;
      const receipt = await sendBatch(
        turn,
        forEveryone((id) => triage(`${id}-T${category}`, minute, category, id)),
      );
      expect(receipt.sin_procesar).toBeNull();
    }
    const rest = await fill(turn, 105);
    expect(rest).toMatchObject({ rechazados: 104, sin_procesar: { cantidad: 1 } });

    for (const event of [
      (id: string) => careStart(`${id}-I`, '07:10', id),
      (id: string) => discharge(`${id}-A`, '07:20', id),
    ]) {
      expect((await sendBatch(turn, forEveryone(event))).sin_procesar).toBeNull();
    }
    expect(turn.store.receipts(turn.turnId)).toHaveLength(LIMITS.maxEventsPerTurn);
    expect(records(turn)).toEqual({ estado: 'lleno', quedan: 0 });
    expect(messageOf(() => turn.arrive('OTRA'))).toBe(`No se registró la llegada de OTRA. ${FULL}`);
    expect(messageOf(() => turn.send(filler()))).toMatch(/^No se registró la llegada de RELLENO\./);
  }, 60_000);

  test('avisa con 400 registros libres o menos, y cuenta personas', async () => {
    const turn = emptyTurn();
    expect(records(turn)).toEqual({ estado: 'con_lugar', quedan: PEOPLE });
    await sendBatch(
      turn,
      people.slice(0, 187).map((id) => arrival(`${id}-L`, '07:00', id)),
    );
    expect(records(turn)).toEqual({ estado: 'con_lugar', quedan: 50 });
    turn.send(arrival('L', '07:00', 'P187'));
    expect(records(turn)).toEqual({ estado: 'por_llenarse', quedan: 49 });
  }, 30_000);

  test('quien sale, o entra a box, devuelve lugar', () => {
    const turn = emptyTurn();
    const left = () => records(turn).quedan;
    turn.send(...waiting('P', '07:00', 5), ...waiting('Q', '07:00', 5));
    expect(left()).toBe(PEOPLE - 2);
    turn.send(careStart('I', '07:10'), careStart('IQ', '07:10', 'Q'));
    expect(left()).toBe(PEOPLE - 1);
  });

  test('extender no gasta el lugar de nadie', () => {
    const turn = emptyTurn();
    turn.advanceTo('2026-12-17T06:00');
    for (let times = 0; times < 20; times++) turn.extend();
    expect(records(turn)).toEqual({ estado: 'con_lugar', quedan: PEOPLE });
  });
});

describe('con el margen casi gastado', () => {
  /** P (C3) en atención desde las 07:00 y `spare` registros además del de su salida. */
  async function nearlyFull(spare: number) {
    const turn = emptyTurn();
    turn.send(...waiting('P', '07:00'));
    turn.passTo('BOX-1');
    await fill(turn, LIMITS.maxEventsPerTurn - 3 - 1 - spare);
    const undoable = turn.app.patient(turn.turnId, 'P').evento_anulable ?? '';
    return { ...turn, undoable };
  }

  test('anular que devuelve a la cola necesita el lugar de su paso y de empeorar', async () => {
    const tight = await nearlyFull(2);
    const { version } = tight.board();
    expect(messageOf(() => tight.undo(tight.undoable))).toBe(noChanges('P'));
    expect(tight.board().version).toBe(version);
    expect(tight.board().en_atencion).toHaveLength(1);

    const enough = await nearlyFull(3);
    expect(enough.undo(enough.undoable).isNew).toBe(true);
    // El lugar guardado alcanza para volver a pasar, y para salir.
    enough.passTo('BOX-2');
    enough.leave();
    expect(patients(enough.board())).toEqual([]);
  }, 30_000);

  test('corregir ocupa un registro más; la salida ya tiene el suyo', async () => {
    const tight = await nearlyFull(0);
    const correct = (turn: typeof tight, box: string) =>
      turn.passTo(box, { corrige: turn.undoable });
    expect(messageOf(() => correct(tight, 'BOX-2'))).toBe(noChanges('P'));
    tight.leave();
    expect(records(tight)).toEqual({ estado: 'lleno', quedan: 0 });

    const enough = await nearlyFull(1);
    expect(correct(enough, 'BOX-2').isNew).toBe(true);
  }, 30_000);

  test('empeorar siempre tiene lugar; otro triage que no cambia nada, no', async () => {
    const turn = emptyTurn();
    turn.send(...waiting('P', '07:00', 3));
    turn.advanceTo('07:30');
    await fill(turn, LIMITS.maxEventsPerTurn - 2 - 4);
    expect(messageOf(() => turn.send(triage('IGUAL', '07:10', 4)))).toBe(noChanges('P'));
    expect(turn.worsen(1).isNew).toBe(true);
    turn.passTo('BOX-1');
    turn.leave();
    expect(errorCode(() => turn.arrive())).toBe('limite_del_turno');
  }, 30_000);

  test('un evento atrasado que devuelve a alguien a la cola no ocupa el lugar de los demás', async () => {
    const setup = async (spare: number) => {
      const turn = emptyTurn();
      turn.send(...waiting('P', '07:00'), careStart('I', '07:10'));
      // Volvió, pero falta la salida anterior: nada de esto cuenta todavía.
      turn.send(arrival('L2', '09:00'), triage('T2', '09:05', 5));
      await fill(turn, LIMITS.maxEventsPerTurn - 5 - 1 - spare);
      return turn;
    };
    // Con la salida vuelve a la cola en C5: necesita 6 lugares, y tenía 1.
    const late = discharge('A', '08:00');
    const tight = await setup(5);
    expect(messageOf(() => tight.send(late))).toBe(noChanges('P'));
    expect(patients(tight.board())).toEqual([]);
    const enough = await setup(6);
    enough.send(late);
    expect(enough.board().cola).toMatchObject([
      { paciente_id: 'P', hora_triage: time('09:05'), categoria_triage: 5 },
    ]);
  }, 30_000);
});

test('aclarar solo ocupa una recepción, y nunca una reservada', async () => {
  const turn = emptyTurn();
  turn.send(...waiting('P', '07:00', 1), arrival('X', '07:30'), triage('Y', '07:32', 1));
  const line = arrival('X', '07:30');
  const received = 4;
  const kept = 2;
  await sendBatch(turn, Array(LIMITS.maxReceiptsPerTurn - received - kept - 1).fill(line));
  const { eventos = [] } = turn.board().por_aclarar[0] ?? {};
  expect(eventos).not.toEqual([]);
  expect(turn.clarify(eventos).isNew).toBe(true);
  expect(messageOf(() => turn.send(line))).toBe(noChanges('P'));
}, 30_000);
