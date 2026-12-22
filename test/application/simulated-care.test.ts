import { describe, expect, test } from 'vitest';
import { nextSimulatedStep } from '../../src/application/simulated-care.ts';
import { loadTurnState } from '../../src/application/turn-state.ts';
import type { ClinicalEvent, Minute } from '../../src/domain/types.ts';
import { officialDay } from '../domain/helpers.ts';
import {
  arrival,
  careStart,
  emptyTurn,
  officialTurn,
  patients,
  simulatedTurn,
  time,
  waiting,
} from './support.ts';

type Turn = ReturnType<typeof simulatedTurn>;
type CareStart = Extract<ClinicalEvent, { kind: 'care_start' }>;

const SEEDS = Array.from({ length: 6 }, (_, index) => index + 1);
const NEXT_DAY = '2026-12-17T06:00';
/** De la llegada a la hora de partida. */
const HANDOVER = 200;
/** La mayor espera de quien pasa en los datos oficiales. */
const LONGEST_WAIT = 374;

const events = ({ store, turnId }: Pick<Turn, 'store' | 'turnId'>) =>
  store.receipts(turnId).map(({ event }) => event);
const startOf = (turn: Turn): Minute => turn.store.turns()[0]?.startsAt ?? 0;

const isCareStart = (event: ClinicalEvent): event is CareStart => event.kind === 'care_start';
const simulatedPasses = (turn: Turn): CareStart[] =>
  events(turn).filter(
    (event): event is CareStart => isCareStart(event) && /^SIM-A-/.test(event.id),
  );
const exits = (turn: Turn) => events(turn).filter(({ id }) => id.startsWith('SIM-S-'));

/** Un turno sin nadie a las 10:00: llega una sola persona, a las 06:00, y se va antes. */
function quietTurn(decide: 'persona' | 'simulacion' = 'simulacion') {
  const [first] = officialDay();
  if (!first) throw new Error('La jornada no tiene eventos.');
  const turn = simulatedTurn(decide, { officialEvents: [first] });
  turn.advanceTo('10:00');
  /** A qué box y a qué hora pasó cada quien. */
  const passed = () =>
    simulatedPasses(turn).map(({ patientId, box, at }) => [
      patientId,
      box,
      clockText(at - startOf(turn)),
    ]);
  const askFor = async (...people: string[]) => {
    for (const patientId of people) turn.app.requestBox(turn.turnId, patientId);
    await turn.timers.advance(0);
  };
  return { ...turn, passed, askFor };
}

function clockText(minute: number): string {
  const total = minute + 360;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Ocupa los boxes 1 a `count` con personas C1, que se quedan al menos 72 minutos. */
function occupy(turn: Turn, count: number, hour = '09:59') {
  for (let box = 1; box <= count; box++) {
    const name = `DENTRO-${box}`;
    turn.send(...waiting(name, '09:50', 1), careStart(`${name}-I`, hour, name, `BOX-${box}`));
  }
}

describe('siempre ocurre lo mismo', () => {
  test.each(['persona', 'simulacion'] as const)(
    'de una vez, minuto a minuto o con un reinicio, la bitácora es idéntica (%s)',
    (decide) => {
      for (const semilla of SEEDS.slice(0, 2)) {
        const atOnce = simulatedTurn(decide, { semilla });
        atOnce.advanceTo('20:00');

        const stepByStep = simulatedTurn(decide, { semilla });
        for (let minute = HANDOVER + 1; minute <= 840; minute++) {
          stepByStep.advanceTo(clockText(minute));
        }
        const before = simulatedTurn(decide, { semilla });
        before.advanceTo('13:07');
        const { app, store } = before.restart();
        const command = { accion: 'avanzar', hasta: time('20:00') };
        app.controlClock(before.turnId, command);

        const received = events(atOnce);
        expect(received.length).toBeGreaterThan(200);
        expect(stepByStep.log()).toEqual(atOnce.log());
        expect(events(stepByStep)).toEqual(received);
        expect(events({ store, turnId: before.turnId })).toEqual(received);
        expect(app.board(before.turnId).cola).toEqual(atOnce.board().cola);
      }
    },
  );

  test('otra semilla da otra jornada', () => {
    const [one, other] = [1, 2].map((semilla) => {
      const turn = simulatedTurn('simulacion', { semilla });
      turn.advanceTo('14:00');
      return exits(turn);
    });
    expect(one).not.toEqual(other);
  });
});

describe('una jornada completa', () => {
  test('a cada quien le toca un box vacío y limpio, se va a su tiempo y nadie espera más que en los datos oficiales', () => {
    const mean = [120, 90, 60, 30, 20];
    const kinds = new Set<string>();
    for (const semilla of SEEDS) {
      const turn = simulatedTurn('simulacion', { semilla });
      turn.advanceTo(NEXT_DAY);
      expect(turn.board().en_atencion).toEqual([]);
      expectShortWaits(turn);

      const leftAt = new Map<string, Minute>();
      const inside = new Map<string, CareStart & { category: number }>();
      const category = new Map<string, number>();
      for (const event of events(turn)) {
        const { patientId, at } = event;
        if (event.kind === 'triage') category.set(patientId, event.category);
        if (event.kind === 'care_start') {
          const own = category.get(patientId) ?? 0;
          const isShared = [...inside.values()].some(({ box }) => box === event.box);
          if (own !== 1) expect(isShared).toBe(false);
          if (!isShared) {
            expect(at - (leftAt.get(event.box) ?? Number.NEGATIVE_INFINITY)).toBeGreaterThanOrEqual(
              10,
            );
          }
          inside.set(patientId, { ...event, category: own });
        }
        if (event.kind === 'discharge' || event.kind === 'hospitalization') {
          const start = inside.get(patientId);
          if (!start) throw new Error('Salió sin haber entrado.');
          const expected = mean[start.category - 1] ?? 0;
          expect(at - start.at).toBeGreaterThanOrEqual(Math.max(10, Math.round(expected * 0.6)));
          expect(at - start.at).toBeLessThanOrEqual(Math.round(expected * 1.4));
          kinds.add(event.kind);
          inside.delete(patientId);
          leftAt.set(start.box, at);
        }
      }
    }
    expect(kinds).toEqual(new Set(['discharge', 'hospitalization']));
  });

  /** Todas las esperas, y que al final no quede nadie. */
  function expectShortWaits(turn: Turn): void {
    expect(patients(turn.board())).toEqual([]);
    const triagedAt = new Map<string, Minute>();
    for (const event of events(turn)) {
      if (event.kind === 'triage') triagedAt.set(event.patientId, event.at);
      if (event.kind !== 'care_start') continue;
      const waited = event.at - (triagedAt.get(event.patientId) ?? 0);
      expect(waited).toBeLessThanOrEqual(LONGEST_WAIT);
    }
  }

  test.each([1, 5])(
    'tampoco con un pedido de box cada 10 minutos, a %i min por segundo',
    async (speed) => {
      for (const semilla of SEEDS.slice(0, 1)) {
        const turn = simulatedTurn('simulacion', { semilla });
        const { app, turnId, beds, timers } = turn;
        let calls = 0;
        // Una de cada cinco falla, y las demás demoran.
        beds.reply = () => (calls++ % 5 === 0 ? 503 : 'ok');
        app.controlClock(turnId, { accion: 'reproducir', velocidad: speed });
        const leave = app.subscribe(turnId, { board() {}, ended() {} });
        while (turn.board().reloj.hora < time('18:00')) {
          const next = turn.board().siguiente_sin_box;
          if (next) app.requestBox(turnId, next);
          await timers.advance(10_000 / speed);
        }
        leave();
        turn.advanceTo(NEXT_DAY);
        expectShortWaits(turn);
      }
    },
  );

  test('el reloj sigue después de la última llegada, hasta que se va la última persona', async () => {
    const turn = simulatedTurn('simulacion');
    turn.advanceTo('17:20');
    const { app, turnId, timers, board } = turn;
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    app.subscribe(turnId, { board() {}, ended() {} });
    await timers.advance(1_500);
    expect(board().reloj).toMatchObject({ hora: time('17:27'), estado: 'en_marcha', aviso: null });
    app.controlClock(turnId, { accion: 'pausar' });
    expect(board().reloj).toMatchObject({ aviso: null, ultimo_evento_guion: time('17:27') });
    app.controlClock(turnId, { accion: 'reproducir', velocidad: 5 });
    await timers.advance(100_000);
    expect(board()).toMatchObject({
      reloj: { hora: '2026-12-17T01:47' },
      cola: [],
      en_atencion: [],
    });
  });

  test('ni con diez pedidos sin respuesta y un avance de 12 horas', () => {
    for (const semilla of SEEDS) {
      const turn = simulatedTurn('simulacion', { semilla });
      turn.advanceTo('11:00');
      for (const patientId of patients(turn.board()).slice(0, 8)) {
        turn.app.requestBox(turn.turnId, patientId);
      }
      turn.advanceTo('23:00');
      expectShortWaits(turn);
    }
  });
});

describe('«Tú decides»', () => {
  test('entrega el turno con gente en la cola y dos boxes vacíos, o más si otro se acaba de desocupar', () => {
    for (const semilla of SEEDS) {
      const { boxes, cola } = simulatedTurn('persona', { semilla }).board();
      const empty = boxes.filter(({ en_atencion }) => en_atencion.length === 0);
      expect(empty.length, `semilla ${semilla}`).toBeGreaterThanOrEqual(2);
      expect(empty.length, `semilla ${semilla}`).toBeLessThanOrEqual(3);
      expect(cola.length).toBeGreaterThan(empty.length);
      // Nadie de C1 espera para que quede un box vacío.
      expect(cola.filter((row) => row.categoria_triage === 1)).toEqual([]);
    }
  });

  test('después de las 09:20 no pasa a nadie, pero sí registra las salidas', () => {
    const turn = simulatedTurn('persona');
    const before = simulatedPasses(turn);
    turn.send(...waiting('GRAVE', '10:00', 1));
    turn.advanceTo('16:00');
    expect(before.length).toBeGreaterThan(5);
    expect(simulatedPasses(turn)).toEqual(before);
    expect(before.every(({ at }) => at <= startOf(turn) + HANDOVER)).toBe(true);
    expect(turn.board().en_atencion).toEqual([]);
    expect(turn.board().cola[0]?.paciente_id).toBe('GRAVE');
  });

  test('a quien pasa una persona también le registra la salida', () => {
    const turn = quietTurn('persona');
    turn.send(...waiting('P', '10:00', 5));
    turn.passTo('BOX-1');
    turn.advanceTo('10:28');
    expect(turn.board().en_atencion).toEqual([]);
    expect(exits(turn).at(-1)?.patientId).toBe('P');
  });
});

describe('a quién pasa', () => {
  test('la primera de la cola va al primer box vacío', () => {
    const turn = quietTurn();
    occupy(turn, 1);
    turn.send(...waiting('C4', '10:00', 4), ...waiting('C3', '10:00', 3));
    turn.advanceTo('10:01');
    expect(turn.passed()).toEqual([
      ['C3', 'BOX-2', '10:01'],
      ['C4', 'BOX-3', '10:01'],
    ]);
  });

  test('un box escrito en minúsculas también está ocupado', () => {
    const turn = quietTurn();
    turn.send(...waiting('X', '09:50', 1), careStart('I', '09:55', 'X', 'box-1'));
    turn.send(...waiting('P', '10:00', 3));
    turn.advanceTo('10:01');
    expect(turn.passed()).toEqual([['P', 'BOX-2', '10:01']]);
  });

  test('sin box, una C1 comparte el de la atención que empezó antes; una C2 espera', () => {
    const turn = quietTurn();
    occupy(turn, 8);
    turn.send(...waiting('ANTES', '09:40', 1), careStart('ANTES-I', '09:45', 'ANTES', 'BOX-6'));
    turn.send(...waiting('C2', '09:55', 2), ...waiting('C1', '10:00', 1));
    turn.advanceTo('10:05');
    expect(turn.passed()).toEqual([['C1', 'BOX-6', '10:01']]);
    expect(patients(turn.board())).toEqual(['C2']);
  });

  test('si una persona no se puede pasar, sigue con la próxima', () => {
    const turn = quietTurn();
    turn.send(...waiting('P', '10:00', 2), ...waiting('Q', '10:00', 3));
    const [record] = turn.store.turns();
    if (!record) throw new Error('No hay turno.');
    const state = loadTurnState(turn.store, record);
    expect(nextSimulatedStep(state)).toMatchObject({ patientId: 'P', box: 'BOX-1' });
    expect(nextSimulatedStep(state, new Set(['P']))).toMatchObject({ patientId: 'Q' });
    expect(nextSimulatedStep(state, new Set(['P', 'Q']))).toBeNull();
  });
});

describe('quien pidió box', () => {
  test('pasa a los 3 minutos de saber cuál es, y su box no se le da a otro', async () => {
    const turn = quietTurn();
    turn.send(...waiting('P', '10:00', 3));
    await turn.askFor('P');
    turn.send(...waiting('Q', '10:00', 4));
    turn.advanceTo('10:02');
    expect(turn.passed()).toEqual([['Q', 'BOX-2', '10:01']]);
    turn.advanceTo('10:03');
    expect(turn.passed().at(-1)).toEqual(['P', 'BOX-1', '10:03']);
    expect(turn.app.patient(turn.turnId, 'P').asignaciones).toMatchObject([
      { estado: 'cerrada', box: 'BOX-1' },
    ]);
  });

  test('un reinicio, o cuánto tardó de verdad, no cambia a qué hora pasa', async () => {
    const turn = quietTurn();
    turn.advanceTo('10:20');
    turn.send(...waiting('P', '10:20', 3));
    turn.beds.reply = () => 'silent';
    await turn.askFor('P');
    turn.advanceTo('10:25');
    turn.beds.reply = () => 'ok';
    await turn.timers.advance(40_000);
    expect(turn.board().cola[0]?.asignacion?.estado).toBe('asignado');

    const { app, store } = turn.restart(3_600_000);
    const advance = (hour: string) =>
      app.controlClock(turn.turnId, { accion: 'avanzar', hasta: time(hour) });
    expect(advance('10:27').en_atencion).toEqual([]);
    expect(advance('10:28').en_atencion).toMatchObject([{ paciente_id: 'P', box: 'BOX-1' }]);
    expect(store.turns()[0]?.clock).toBe(startOf(turn) + 268);
  });

  test('sin respuesta espera 120 minutos; una C2 no espera', async () => {
    const turn = quietTurn();
    turn.beds.reply = () => 'silent';
    turn.send(...waiting('C5', '10:00', 5), ...waiting('C2', '10:00', 2));
    await turn.askFor('C5', 'C2');
    turn.advanceTo('11:59');
    expect(turn.passed()).toEqual([['C2', 'BOX-1', '10:01']]);
    turn.advanceTo('12:00');
    expect(turn.passed().at(-1)?.[0]).toBe('C5');
  });

  test('si su solicitud requiere revisión, espera 10', async () => {
    const turn = quietTurn();
    turn.beds.reply = () => 422;
    turn.send(...waiting('P', '10:00', 3));
    await turn.askFor('P');
    expect(turn.board().cola[0]?.asignacion?.estado).toBe('requiere_revision');
    turn.advanceTo('10:09');
    expect(turn.passed()).toEqual([]);
    turn.advanceTo('10:10');
    expect(turn.passed()).toEqual([['P', 'BOX-1', '10:10']]);
  });

  test('con el mismo box para dos, entra la primera y la otra lo sigue esperando', async () => {
    const turn = quietTurn();
    turn.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-1' } });
    turn.send(...waiting('SEGUNDA', '10:00', 4), ...waiting('PRIMERA', '10:00', 3));
    await turn.askFor('SEGUNDA', 'PRIMERA');
    turn.advanceTo('13:00');
    const leftAt = exits(turn).find(({ patientId }) => patientId === 'PRIMERA')?.at ?? 0;
    expect(turn.passed()).toEqual([
      ['PRIMERA', 'BOX-1', '10:03'],
      ['SEGUNDA', 'BOX-1', clockText(leftAt + 10 - startOf(turn))],
    ]);
  });

  test('una C2 con su box ocupado va a otro', async () => {
    const turn = quietTurn();
    turn.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-1' } });
    occupy(turn, 1);
    turn.send(...waiting('C2', '10:00', 2), ...waiting('C3', '10:00', 3));
    await turn.askFor('C2', 'C3');
    turn.advanceTo('10:30');
    expect(turn.passed()).toEqual([['C2', 'BOX-2', '10:01']]);
  });

  test('si no queda otro, una C2 usa el box que espera a alguien menos urgente', async () => {
    const turn = quietTurn();
    occupy(turn, 7);
    turn.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-8' } });
    turn.send(...waiting('C4', '10:00', 4));
    await turn.askFor('C4');
    turn.advanceTo('10:02');
    turn.send(...waiting('C2', '10:02', 2));
    turn.advanceTo('10:03');
    expect(turn.passed()).toEqual([['C2', 'BOX-8', '10:03']]);
  });

  test('pero no el que espera a otra tan urgente', async () => {
    const turn = quietTurn();
    occupy(turn, 7);
    turn.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-8' } });
    turn.send(...waiting('CON-BOX', '10:00', 2));
    await turn.askFor('CON-BOX');
    turn.send(...waiting('OTRA', '09:58', 2));
    turn.advanceTo('10:03');
    expect(turn.passed()).toEqual([['CON-BOX', 'BOX-8', '10:03']]);
  });

  test('un box que no es de los ocho no la deja esperando para siempre', async () => {
    const turn = quietTurn();
    turn.beds.reply = ({ patientId }) => ({ body: { paciente_id: patientId, box: 'BOX-99' } });
    turn.send(...waiting('P', '10:00', 4));
    await turn.askFor('P');
    turn.advanceTo('10:01');
    expect(turn.passed()).toEqual([['P', 'BOX-1', '10:01']]);
  });
});

describe('con el sistema de camas caído', () => {
  test('solo pasan C1 y C2, y quien ya tenía su box', async () => {
    const turn = quietTurn();
    turn.send(...waiting('CON-BOX', '10:00', 5));
    await turn.askFor('CON-BOX');
    turn.app.controlSimulator(turn.turnId, { caido: true });
    turn.send(...waiting('C3', '10:00', 3), ...waiting('C2', '10:00', 2));
    turn.advanceTo('10:30');
    expect(turn.passed()).toEqual([
      ['C2', 'BOX-2', '10:01'],
      ['CON-BOX', 'BOX-1', '10:03'],
    ]);
    turn.app.controlSimulator(turn.turnId, { caido: false });
    turn.advanceTo('10:31');
    expect(turn.passed().at(-1)?.[0]).toBe('C3');
  });

  test('en ningún turno impide que una persona pase a quien quiera', () => {
    const live = emptyTurn();
    const { turno } = live.app.createTurn({ datos: 'en_vivo', inicio: time('06:00') });
    const day = officialTurn();
    day.advanceTo('08:00');
    for (const { app, turnId } of [
      emptyTurn(),
      day,
      quietTurn(),
      { ...live, turnId: turno.turno_id },
    ]) {
      app.controlSimulator(turnId, { caido: true });
      app.registerArrival(turnId, 'A-MANO', {});
      const visita = () => app.patient(turnId, 'A-MANO').episodios.at(-1)?.visita;
      app.registerTriage(turnId, 'A-MANO', { visita: visita(), categoria: 5 });
      expect(app.startCare(turnId, 'A-MANO', { visita: visita(), box: 'BOX-7' }).isNew).toBe(true);
    }
  });
});

describe('lo que una persona anula', () => {
  test('no se vuelve a pasar a esa persona durante 10 minutos', () => {
    const turn = quietTurn();
    turn.send(...waiting('P', '10:00', 1));
    const { evento_anulable } = turn.passTo('BOX-4').response;
    turn.undo(evento_anulable);
    turn.advanceTo('10:09');
    expect(turn.passed()).toEqual([]);
    turn.advanceTo('10:10');
    expect(turn.passed()).toEqual([['P', 'BOX-1', '10:10']]);
  });

  test('ni se vuelve a registrar una salida anulada', () => {
    const turn = quietTurn();
    turn.send(...waiting('P', '07:00', 5));
    turn.passTo('BOX-4', { hora: time('08:00') });
    turn.undo(turn.leave().response.evento_anulable);
    turn.advanceTo('10:09');
    expect(turn.board().en_atencion).toHaveLength(1);
    turn.advanceTo('10:10');
    expect(turn.board().en_atencion).toEqual([]);
  });

  test('lo anulado en una visita anterior no cuenta', () => {
    const turn = quietTurn();
    turn.send(...waiting('P', '09:00', 5));
    turn.undo(turn.passTo('BOX-4', { hora: time('09:10') }).response.evento_anulable);
    turn.passTo('BOX-5', { hora: time('09:20') });
    turn.leave('alta', { hora: time('09:40') });
    turn.send(arrival('OTRA', '10:00'));
    turn.classify(3);
    turn.advanceTo('10:01');
    expect(turn.passed()).toEqual([['P', 'BOX-1', '10:01']]);
  });
});
