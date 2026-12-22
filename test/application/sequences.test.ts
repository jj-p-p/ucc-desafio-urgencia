import fc from 'fast-check';
import { expect, test } from 'vitest';
import { boardOf } from '../../src/application/board.ts';
import { ApplicationError } from '../../src/application/errors.ts';
import type { OrderResult, Store } from '../../src/application/ports.ts';
import { loadTurnState } from '../../src/application/turn-state.ts';
import type { AlertView, Board, CategoryNumber, IncomingEvent } from '../../src/contract.ts';
import { sharePatientMovements } from '../../src/patient-movements.ts';
import { openSimulatorStore } from '../../src/simulator/store.ts';
import {
  type BedReply,
  errorCode,
  fullLog,
  memoryStore,
  type Service,
  startService,
  time,
} from './support.ts';

/** Secuencias completas al azar: eventos, camas, reloj, fallas al guardar, cortes y reinicios. */

const PATIENTS = ['P', 'Q', 'R'];
const MINUTE = 60_000;
const START = Date.parse(`${time('06:00')}Z`);
const KINDS = ['llegada', 'triage', 'inicio_atencion', 'alta'] as const;

const timeAt = (ms: number) => new Date(ms).toISOString().slice(0, 16);

function toEvent(
  id: string,
  { patient, category }: { patient: string; category: CategoryNumber },
  kind: (typeof KINDS)[number],
  minute: number,
): IncomingEvent {
  const base = {
    event_id: id,
    paciente_id: patient,
    fecha_hora: timeAt(START + minute * MINUTE),
  };
  if (kind === 'triage') return { ...base, tipo: kind, categoria: category };
  if (kind === 'inicio_atencion') return { ...base, tipo: kind, box: 'BOX-1' };
  return { ...base, tipo: kind };
}

const who = {
  patient: fc.constantFrom(...PATIENTS),
  category: fc.constantFrom<CategoryNumber>(1, 2, 3, 5),
};
/** Pocas horas distintas: así abundan los empates y lo que llega atrasado. */
const minute = fc.integer({ min: 0, max: 24 }).map((slot) => slot * 15);
const farAway = fc.constant(600_000);

/** Un evento suelto con un identificador que se repite, a veces con otro contenido. */
const oneEvent = fc
  .record({
    ...who,
    id: fc.nat(25),
    kind: fc.constantFrom(...KINDS),
    minute: fc.oneof({ weight: 20, arbitrary: minute }, { weight: 1, arbitrary: farAway }),
  })
  .map((value) => [toEvent(`E${value.id}`, value, value.kind, value.minute)]);

/** Una visita, completa o cortada, que puede ser anterior a lo ya recibido. */
const visit = fc
  .record({
    ...who,
    id: fc.uuid(),
    minute,
    gaps: fc.tuple(fc.nat(20), fc.nat(60), fc.nat(60)),
    length: fc.integer({ min: 2, max: KINDS.length }),
  })
  .map((value) => {
    let at = value.minute;
    return KINDS.slice(0, value.length).map((kind, index) => {
      at += value.gaps[index - 1] ?? 0;
      return toEvent(`${value.id}-${index}`, value, kind, at);
    });
  });

const step = fc.oneof(
  {
    weight: 10,
    arbitrary: fc.oneof(oneEvent, visit).map((events) => ({ type: 'send' as const, events })),
  },
  { weight: 5, arbitrary: fc.nat(2).map((place) => ({ type: 'request' as const, place })) },
  {
    weight: 8,
    arbitrary: fc
      .record({
        ...who,
        kind: fc.constantFrom(...KINDS),
        box: fc.constantFrom('BOX-1', 'BOX-2'),
        /** Minutos antes de la hora del turno, o sin hora. */
        ago: fc.option(fc.nat(90), { nil: undefined }),
        /** Corrige lo último que se registró, o dice que empeoró. */
        changes: fc.constantFrom('nada', 'nada', 'corrige', 'empeoro'),
      })
      .map((value) => ({ type: 'order' as const, ...value })),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom<BedReply>('ok', 'lost', 'silent', 503, 409, { body: null })
      .map((reply) => ({ type: 'beds' as const, reply })),
  },
  {
    weight: 5,
    arbitrary: fc
      .record({
        patient: who.patient,
        reason: fc.constantFrom('persona_equivocada', 'no_entro'),
      })
      .map((value) => ({ type: 'undo' as const, ...value })),
  },
  { weight: 2, arbitrary: fc.constant({ type: 'clarify' as const }) },
  { weight: 2, arbitrary: fc.constant({ type: 'stay' as const }) },
  { weight: 3, arbitrary: fc.nat(40_000).map((ms) => ({ type: 'wait' as const, ms })) },
  { weight: 1, arbitrary: fc.boolean().map((caido) => ({ type: 'down' as const, caido })) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom('real', 1, 15)
      .map((velocidad) => ({ type: 'play' as const, velocidad })),
  },
  { weight: 1, arbitrary: fc.constant({ type: 'extend' as const }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(600, 1_430, 1_439).map((minutes) => ({
      type: 'advance' as const,
      minutes,
    })),
  },
  { weight: 1, arbitrary: fc.nat(90).map((minutes) => ({ type: 'advance' as const, minutes })) },
  { weight: 1, arbitrary: fc.constant({ type: 'pause' as const }) },
  { weight: 1, arbitrary: fc.nat(8).map((after) => ({ type: 'fail' as const, after })) },
  {
    weight: 2,
    arbitrary: fc
      .record({ after: fc.nat(25), ms: fc.nat(20_000) })
      .map((value) => ({ type: 'crash' as const, ...value })),
  },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

const sources = fc.constantFrom('vacio' as const, 'en_vivo' as const);

const DISK_ERROR = 'Disco lleno.';
const WRITES: ReadonlySet<PropertyKey> = new Set([
  'updateTurn',
  'appendReceipt',
  'appendOrder',
  'appendLog',
  'saveAssignment',
  'saveAttempt',
]);

/** Store real que falla en la escritura indicada: una vez o, si el proceso muere, desde ahí. */
function fragileStore(store: Store) {
  let left = Infinity;
  let isDying = false;
  const write = () => {
    left -= 1;
    if (left === 0 || (left < 0 && isDying)) throw new Error(DISK_ERROR);
  };
  const proxy = new Proxy(store, {
    get(target, property: keyof Store) {
      if (property === 'transaction') {
        return <T>(work: () => T) =>
          target.transaction(() => {
            const result = work();
            // También se puede cortar con todo escrito y sin confirmar.
            write();
            return result;
          });
      }
      if (!WRITES.has(property)) return target[property];
      return (...args: unknown[]) => {
        write();
        return (target[property] as (...values: unknown[]) => unknown)(...args);
      };
    },
  });
  const setFailure = (after: number, dies: boolean) => {
    left = after + 1;
    isDying = dies;
  };
  return {
    store: proxy,
    failOnce: (after: number) => setFailure(after, false),
    dieAfter: (after: number) => setFailure(after, true),
    heal: () => setFailure(Infinity, false),
  };
}

/** Aplica un paso del guion. Que el turno no admita una orden también es un resultado válido. */
async function run(action: Step, { app, timers }: Service, turnId: string): Promise<void> {
  const clock = (command: unknown) => errorCode(() => app.controlClock(turnId, command));
  switch (action.type) {
    case 'send':
      for (const event of action.events) sendEvent(event, app, turnId);
      return;
    case 'request': {
      const row = app.board(turnId).cola[action.place];
      const { hora, fin } = app.board(turnId).reloj;
      if (!row || hora === fin) return;
      const { clave } = app.requestBox(turnId, row.paciente_id);
      const { cola } = app.board(turnId);
      expect(
        cola.find(({ paciente_id }) => paciente_id === row.paciente_id)?.asignacion?.clave,
      ).toBe(clave);
      return;
    }
    case 'order':
      return runOrder(action, app, turnId);
    case 'undo':
      return undoLast(action, app, turnId);
    case 'clarify':
      return clarifyAll(app, turnId);
    case 'stay':
      return confirmLongest(app, turnId);
    case 'wait':
      return timers.advance(action.ms);
    case 'play':
      clock({ accion: 'reproducir', velocidad: action.velocidad });
      return;
    case 'pause':
      clock({ accion: 'pausar' });
      return;
    case 'advance': {
      const now = Date.parse(`${app.board(turnId).reloj.hora}Z`);
      clock({ accion: 'avanzar', hasta: timeAt(now + action.minutes * MINUTE) });
      return;
    }
    case 'extend':
      return extendTurn(app, turnId);
  }
}

/** En vivo no se aceptan horas que todavía no llegan. */
function sendEvent(event: IncomingEvent, app: Service['app'], turnId: string): void {
  try {
    app.receive(turnId, event);
  } catch (error) {
    if (!(error instanceof ApplicationError)) throw error;
    const { turno, reloj } = app.board(turnId);
    expect([turno.datos, event.fecha_hora > reloj.hora]).toEqual(['en_vivo', true]);
  }
}

/** Extender no cambia nada de lo que se ve, salvo el fin. */
function extendTurn(app: Service['app'], turnId: string): void {
  const before = app.board(turnId);
  if (before.turno.datos === 'en_vivo') return;
  const { board, isNew } = app.extend(turnId, { fin: before.reloj.fin });
  expect(isNew).toBe(true);
  expect(app.extend(turnId, { fin: before.reloj.fin }).isNew, 'doble toque').toBe(false);
  expect({ ...board.reloj, fin: '' }).toEqual({ ...before.reloj, fin: '' });
  const people = ({ cola, esperando_triage, en_atencion, por_aclarar }: Board) => [
    ...[...cola, ...esperando_triage, ...en_atencion, ...por_aclarar].map(idOf),
    ...cola.map(({ espera_min }) => espera_min),
  ];
  expect(people(board)).toEqual(people(before));
}

/**
 * Una orden del tablero cambia algo y se ve, dice que ya era así, o la rechazan: en los dos últimos
 * casos nada cambia. Repetirla enseguida nunca registra otra vez.
 */
function runOrder(
  { kind, patient, category, box, ago, changes: change }: Extract<Step, { type: 'order' }>,
  app: Service['app'],
  turnId: string,
): void {
  const before = app.board(turnId);
  const hora =
    ago === undefined ? undefined : timeAt(Date.parse(`${before.reloj.hora}Z`) - ago * MINUTE);
  const time = hora === undefined ? {} : { hora };
  const isKnown = errorCode(() => app.patient(turnId, patient)) === null;
  const person = isKnown ? app.patient(turnId, patient) : null;
  const seen = {
    visita: person?.episodios.at(-1)?.visita ?? 'ninguna:0',
    ...(change === 'corrige' ? { corrige: person?.evento_anulable ?? 'ninguno' } : time),
    ...(change === 'empeoro' && kind === 'triage' && { empeoro: true }),
  };
  const send = () => {
    if (kind === 'llegada') return app.registerArrival(turnId, patient, time);
    if (kind === 'triage')
      return app.registerTriage(turnId, patient, { ...seen, categoria: category });
    if (kind === 'inicio_atencion') return app.startCare(turnId, patient, { ...seen, box });
    return app.endCare(turnId, patient, { ...seen, tipo: 'alta' });
  };
  const isNew = changes(send);
  expect(app.board(turnId).version !== before.version, 'cambia solo si es nueva').toBe(isNew);
  // Una llegada que faltaba puede traer su triage: repetirla ya no es lo que hay, y se rechaza.
  expect(changes(send), 'repetida enseguida').toBe(false);
}

/** Quien se anula vuelve a verse donde estaba, y repetirlo ya no cambia nada. */
function undoLast(
  { patient: patientId, reason: motivo }: Extract<Step, { type: 'undo' }>,
  app: Service['app'],
  turnId: string,
): void {
  if (errorCode(() => app.patient(turnId, patientId)) !== null) return;
  const { evento_anulable: target } = app.patient(turnId, patientId);
  if (target === null) return;
  const send = () => app.annul(turnId, target, { motivo });
  const isNew = changes(send);
  const { hora_triage: before } = app.patient(turnId, patientId).episodios.at(-1) ?? {};
  if (!isNew) return;
  expect(changes(send), 'anulada enseguida').toBe(false);
  const row = app.board(turnId).cola.find(({ paciente_id }) => paciente_id === patientId);
  if (row) expect(row.hora_triage, 'conserva su espera').toBe(before);
}

/** Reinicia su cuenta y no cambia nada más. */
function confirmLongest(app: Service['app'], turnId: string): void {
  const { en_atencion, reloj } = app.board(turnId);
  const [row] = en_atencion;
  if (!row || reloj.hora === reloj.fin) return;
  const { paciente_id, visita } = row;
  app.confirmStay(turnId, paciente_id, { visita });
  expect(app.board(turnId).en_atencion[0]).toEqual({
    ...row,
    salida: 'en_plazo',
    confirmada_a_las: reloj.hora,
  });
}

/** Lo que se puede aclarar sale de la vista de una vez. */
function clarifyAll(app: Service['app'], turnId: string): void {
  const clearable = ['codigo_repetido', 'salida_tras_anular', 'evento_no_registrado'];
  const shown = ({ por_aclarar, boxes }: Board) => [
    ...por_aclarar
      .filter(({ causa }) => clearable.includes(causa))
      .map(({ paciente_id, eventos }) => ({ paciente_id, eventos })),
    ...boxes.flatMap(({ paso_por_registrar: step }) =>
      step ? [{ paciente_id: step.paciente_id, eventos: [step.evento] }] : [],
    ),
  ];
  for (const { paciente_id, eventos } of shown(app.board(turnId))) {
    app.clarify(turnId, paciente_id, { eventos });
    expect(shown(app.board(turnId))).not.toContainEqual({ paciente_id, eventos });
  }
}

function changes(send: () => OrderResult): boolean {
  try {
    return send().isNew;
  } catch (error) {
    if (error instanceof ApplicationError) return false;
    throw error;
  }
}

/** Lo que se ve es lo que cuenta el diario, con cada persona a la vista y una clave por espera. */
function checkTurn(app: Service['app'], store: Store, turnId: string): void {
  const { arranque: _, version: __, turno, ...board } = app.board(turnId);
  const record = store.turns().find(({ id }) => id === turnId);
  if (!record) throw new Error('El turno no está guardado.');
  const rebuilt = boardOf(loadTurnState(store, record), { script: [], timeScale: 1 });
  // La reproducción y las consultas sin respuesta no se guardan; la caída general, sí.
  const saved = ({ reloj, sistema_camas, ...rest }: typeof rebuilt) => ({
    ...rest,
    hora: reloj.hora,
    isDown: sistema_camas.estado === 'caido',
  });
  expect(saved(board)).toEqual(saved(rebuilt));

  const queued = board.cola.map(({ paciente_id }) => paciente_id);
  const visible = [...queued, ...[board.esperando_triage, board.por_aclarar].flat().map(idOf)];
  for (const patientId of PATIENTS) {
    const open = store
      .assignments(turnId)
      .filter((item) => item.patientId === patientId)
      .filter(({ state }) => !['superseded', 'closed'].includes(state.status));
    expect(open.length, 'solicitudes abiertas').toBeLessThanOrEqual(1);
    if (open.length > 0) expect(visible, 'pide box y no espera').toContain(patientId);
    const row = board.cola.find(({ paciente_id }) => paciente_id === patientId);
    if (row?.asignacion?.estado !== 'cerrada') {
      expect(row?.asignacion?.clave).toBe(row && open[0]?.key);
    }
  }

  const current = board.alertas.filter(({ vigente }) => vigente);
  expect(new Set(board.alertas.map(({ alerta_id }) => alerta_id)).size).toBe(board.alertas.length);
  expect(current.some(({ tipo }) => tipo === 'sistema_camas_caido')).toBe(saved(board).isDown);
  const isFor = (alert: AlertView) => (patientId: string) => alert.paciente_id === patientId;
  for (const group of Object.values(Object.groupBy(current, ({ tipo, nivel }) => tipo + nivel))) {
    if (!group || group[0]?.tipo === 'por_aclarar') continue;
    const places = group.map((alert) => queued.findIndex(isFor(alert))).filter((at) => at >= 0);
    expect(places, 'avisos en el orden de la cola').toEqual(places.toSorted((a, b) => a - b));
  }
}

const idOf = ({ paciente_id }: { paciente_id: string }) => paciente_id;

test('con cualquier secuencia de eventos, fallas, cortes y reinicios nadie se pierde ni se olvida un box', async () => {
  await fc.assert(
    fc.asyncProperty(
      sources,
      fc.array(step, { minLength: 5, maxLength: 60 }),
      async (datos, steps) => {
        const saved = memoryStore();
        const fragile = fragileStore(saved);
        let reply: BedReply = 'ok';
        // El sistema de camas lleva su propia cuenta, solo con los movimientos que recibe.
        const ward = openSimulatorStore(':memory:');
        let isWardDown = false;
        const movements = sharePatientMovements({
          store: fragile.store,
          simulator: { ...ward, lastHeard: (id) => (isWardDown ? null : ward.lastHeard(id)) },
          log: (_, data) => expect.fail(String(data?.error)),
        });
        let service = startService({ store: movements.store });
        const turnId = service.app.createTurn({ datos, inicio: time('06:00') }).turno.turno_id;
        ward.createSpace(turnId, 1);
        movements.deliver(turnId);
        const unsaved: string[] = [];
        service.beds.reply = ({ key }) => {
          const isRequesting = saved
            .assignments(turnId)
            .some((item) => item.key === key && item.state.status === 'requesting');
          const attempt = saved.attempts(turnId).findLast((item) => item.key === key);
          if (key !== null && !(isRequesting && attempt?.result === null)) unsaved.push(key);
          return reply;
        };

        let shown: Board | null = null;
        const connect = () => {
          let isFirst = true;
          const broken = () => {
            if (!isFirst) throw new Error('Se cortó.');
            isFirst = false;
          };
          service.app.subscribe(turnId, { board: broken, ended() {} });
          service.app.subscribe(turnId, {
            board(board) {
              shown = board;
            },
            ended() {},
          });
        };
        const check = () => {
          checkTurn(service.app, saved, turnId);
          expect(shown).toEqual(service.app.board(turnId));
          expect(unsaved, 'envíos sin guardar').toEqual([]);
          if (isWardDown) return;
          const inBoxes = service.app
            .board(turnId)
            .en_atencion.map(({ paciente_id, box }) => ({ patientId: paciente_id, box }));
          const known = ward.occupants(turnId);
          expect(new Set(known), 'quién está en cada box').toEqual(new Set(inBoxes));
        };
        connect();

        for (const action of steps) {
          if (action.type === 'beds') reply = action.reply;
          else if (action.type === 'down') {
            fragile.heal();
            service.app.controlSimulator(turnId, { caido: action.caido });
            isWardDown = action.caido;
            movements.deliver(turnId);
          } else if (action.type === 'fail') fragile.failOnce(action.after);
          else if (action.type === 'crash') {
            fragile.dieAfter(action.after);
            await service.timers.advance(action.ms);
            // Lo que quede en curso ya no se puede guardar.
            fragile.dieAfter(0);
            await service.timers.advance(0);
            fragile.heal();
            movements.forget(turnId);
            service = service.restart(action.ms);
            connect();
          } else {
            await run(action, service, turnId).catch((error: Error) => {
              const { message } = error.cause instanceof Error ? error.cause : error;
              if (message !== DISK_ERROR) throw error;
            });
          }
          check();
        }

        fragile.heal();
        reply = 'ok';
        service.app.controlSimulator(turnId, { caido: false });
        isWardDown = false;
        movements.deliver(turnId);
        await service.timers.advance(30 * MINUTE);
        check();
        const { hora, fin } = service.app.board(turnId).reloj;
        const settled = ['assigned', 'closed', 'needs_review'];
        // Con el turno terminado no se repite nada: lo pendiente espera a que lo extiendan.
        if (hora === fin) settled.push('pending');
        const assignments = new Map(
          saved.assignments(turnId).map(({ key, state }) => [key, state]),
        );
        for (const [key, state] of assignments) {
          expect(settled).toContain(state.status);
          if ('box' in state) expect(state.box).toBe(service.beds.boxes.get(key) ?? null);
        }
        expect([...service.beds.boxes.keys()].filter((key) => !assignments.has(key))).toEqual([]);

        for (const [index, entry] of fullLog(service.app, turnId).entries()) {
          expect(entry.secuencia).toBe(index + 1);
          // Un rechazo se avisa al recibirlo, aunque su hora sea posterior.
          if (entry.tipo === 'evento_rechazado') continue;
          expect(entry.hora <= entry.registrada_a_las, 'registro con hora futura').toBe(true);
        }
      },
    ),
    { numRuns: 150 },
  );
}, 120_000);
