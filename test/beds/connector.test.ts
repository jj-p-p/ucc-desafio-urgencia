import { getEventListeners } from 'node:events';
import { describe, expect, test } from 'vitest';
import type { AttemptOutcome } from '../../src/beds/types.ts';
import { assigned, REQUEST, type Step, scenario } from './support.ts';

/** Más que una ronda completa: tres límites y dos pausas. */
const LONG = 20_000;

describe('una ronda', () => {
  test('falla dos veces y luego funciona: 3 llamadas con la misma clave y un box', async () => {
    const round = scenario([{ status: 503 }, { after: 40, status: 503 }, assigned('BOX-3', 100)]);
    const outcome = round.request();
    await round.timers.advance(LONG);

    expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-3', attempts: 3 });
    expect(round.calls.map((call) => call.request)).toEqual([REQUEST, REQUEST, REQUEST]);
    expect(round.notes).toEqual([
      { started: 1, at: 0 },
      { finished: 1, outcome: { kind: 'unavailable', status: 503 }, elapsedMs: 0 },
      { started: 2, at: 250 },
      { finished: 2, outcome: { kind: 'unavailable', status: 503 }, elapsedMs: 40 },
      { started: 3, at: 790 },
      { finished: 3, outcome: { kind: 'assigned', box: 'BOX-3' }, elapsedMs: 100 },
    ]);
  });

  test('si responde al primer intento no vuelve a pedir', async () => {
    const round = scenario([assigned()]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-3', attempts: 1 });
    expect(round.calls).toHaveLength(1);
  });

  test('con el sistema caído hace 3 llamadas, se rinde y no deja nada pendiente', async () => {
    const round = scenario([{ status: 503 }, { status: 503 }, { status: 503 }]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    expect(await outcome).toEqual({ kind: 'exhausted' });
    expect(round.calls).toHaveLength(3);
    expect(round.timers.pending).toBe(0);
    expect(getEventListeners(round.abort.signal, 'abort')).toHaveLength(0);
  });

  test('las pausas crecen hasta un 50 % según el azar', async () => {
    const steps: Step[] = [{ status: 503 }, { status: 503 }, { status: 503 }];
    const starts = async (random: number, timeScale = 1) => {
      const round = scenario(steps, { random: () => random, timeScale });
      void round.request();
      await round.timers.advance(LONG);
      return round.calls.map((call) => call.at);
    };
    expect(await starts(0)).toEqual([0, 250, 750]);
    expect(await starts(0.5)).toEqual([0, 312.5, 937.5]);
    expect(await starts(1)).toEqual([0, 375, 1_125]);
    expect(await starts(0, 0.1)).toEqual([0, 25, 75]);
  });
});

describe('límite de 3 segundos', () => {
  test('una respuesta a los 2.999 ms sirve', async () => {
    const round = scenario([assigned('BOX-3', 2_999)]);
    const outcome = round.request();
    await round.timers.advance(2_999);
    expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-3', attempts: 1 });
    expect(round.timers.pending).toBe(0);
    expect(round.calls[0]?.signal.aborted).toBe(false);
  });

  test('una respuesta a los 3.001 ms llega tarde: corta el intento, la ignora y repite', async () => {
    const round = scenario([assigned('BOX-9', 3_001), assigned('BOX-3', 500)]);
    const outcome = round.request();
    await round.timers.advance(2_999);
    expect(round.calls[0]?.signal.aborted).toBe(false);
    await round.timers.advance(1);
    expect(round.calls[0]?.signal.aborted).toBe(true);
    await round.timers.advance(LONG);

    expect(await outcome).toEqual({ kind: 'assigned', box: 'BOX-3', attempts: 2 });
    expect(round.notes).toEqual([
      { started: 1, at: 0 },
      { finished: 1, outcome: { kind: 'timeout' }, elapsedMs: 3_000 },
      { started: 2, at: 3_250 },
      { finished: 2, outcome: { kind: 'assigned', box: 'BOX-3' }, elapsedMs: 500 },
    ]);
  });

  test('la escala de tiempo también divide el límite', async () => {
    const round = scenario(['never', assigned()], { timeScale: 0.1 });
    const outcome = round.request();
    await round.timers.advance(325);
    expect(await outcome).toMatchObject({ kind: 'assigned', attempts: 2 });
    expect(round.notes[1]).toEqual({ finished: 1, outcome: { kind: 'timeout' }, elapsedMs: 300 });
  });

  test('los milisegundos se informan enteros', async () => {
    const round = scenario([assigned('BOX-3', 10.6)]);
    void round.request();
    await round.timers.advance(LONG);
    expect(round.notes[1]).toMatchObject({ elapsedMs: 11 });
  });
});

describe('qué significa cada respuesta', () => {
  async function firstOutcome(step: Step): Promise<AttemptOutcome> {
    const round = scenario([step, 'never']);
    void round.request();
    await round.timers.advance(100);
    const note = round.notes[1];
    if (!note || !('finished' in note)) throw new Error('El intento no terminó.');
    return note.outcome;
  }

  test.each([408, 429, 500, 503, 599])('%d: no disponible', async (status) => {
    expect(await firstOutcome({ status })).toEqual({ kind: 'unavailable', status });
  });

  test.each([199, 300, 302, 400, 404, 409, 499])('%d: rechazo, sin repetir', async (status) => {
    const { body } = assigned() as { body: unknown };
    const round = scenario([{ status, body }]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    expect(await outcome).toEqual({ kind: 'refused', status, attempts: 1 });
    expect(round.notes[1]).toMatchObject({ outcome: { kind: 'refused', status } });
    expect(round.calls).toHaveLength(1);
  });

  test.each([200, 201, 299])('%d con box: asignado', async (status) => {
    const { body } = assigned() as { body: unknown };
    expect(await firstOutcome({ status, body })).toEqual({ kind: 'assigned', box: 'BOX-3' });
  });

  test.each(['3', '-3', 'B'.repeat(64)])('acepta el box «%s»', async (box) => {
    const { body } = assigned(box) as { body: unknown };
    expect(await firstOutcome({ status: 200, body })).toEqual({ kind: 'assigned', box });
  });

  const patient = REQUEST.patientId;
  test.each([
    ['sin JSON', null],
    ['con un texto', 'BOX-3'],
    ['sin box', { paciente_id: patient }],
    ['con box vacío', { paciente_id: patient, box: '' }],
    ['con box numérico', { paciente_id: patient, box: 3 }],
    ['con espacio al inicio del box', { paciente_id: patient, box: ' BOX-3' }],
    ['con espacio al final del box', { paciente_id: patient, box: 'BOX-3 ' }],
    ['con un carácter que un evento no podría traer', { paciente_id: patient, box: 'BOX/3' }],
    ['con un box sin letras ni números', { paciente_id: patient, box: '---' }],
    ['con box de 65 caracteres', { paciente_id: patient, box: 'B'.repeat(65) }],
    ['sin paciente', { box: 'BOX-3' }],
    ['de otro paciente', { paciente_id: 'PAC-999', box: 'BOX-3' }],
  ])('200 %s: respuesta inválida, y se repite', async (_, body) => {
    const round = scenario([{ status: 200, body }, assigned()]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    expect(round.notes[1]).toMatchObject({ outcome: { kind: 'invalid_response' } });
    expect(await outcome).toMatchObject({ kind: 'assigned', attempts: 2 });
  });

  test('una falla de red se repite', async () => {
    const round = scenario([{ error: new Error('ECONNRESET') }, assigned()]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    expect(round.notes[1]).toMatchObject({ outcome: { kind: 'network' } });
    expect(await outcome).toMatchObject({ kind: 'assigned', attempts: 2 });
  });
});

describe('avisos a quien observa', () => {
  test('el aviso ocurre antes de enviar, y si lanza no se envía', async () => {
    const round = scenario([]);
    const failure = new Error('No se pudo guardar.');
    const outcome = round.connector.requestBox(
      REQUEST,
      {
        attemptStarted: () => {
          throw failure;
        },
        attemptFinished: () => {},
      },
      round.abort.signal,
    );
    await expect(outcome).rejects.toBe(failure);
    expect(round.calls).toHaveLength(0);
  });

  test('si cancela al enterarse del intento, no se envía', async () => {
    const round = scenario([]);
    const outcome = round.connector.requestBox(
      REQUEST,
      { attemptStarted: () => round.abort.abort(), attemptFinished: () => {} },
      round.abort.signal,
    );
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(round.calls).toHaveLength(0);
  });
});

describe('cancelar', () => {
  test('antes de empezar: no avisa ni envía', async () => {
    const round = scenario([]);
    round.abort.abort();
    expect(await round.request()).toEqual({ kind: 'cancelled' });
    expect([round.notes, round.calls]).toEqual([[], []]);
  });

  test('con un intento en curso: lo corta, termina de inmediato y no avisa más', async () => {
    const round = scenario([assigned('BOX-3', 1_000)]);
    const outcome = round.request();
    await round.timers.advance(500);
    round.abort.abort();

    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(round.calls[0]?.signal.aborted).toBe(true);
    await round.timers.advance(LONG);
    expect(round.notes).toEqual([{ started: 1, at: 0 }]);
    expect(round.calls).toHaveLength(1);
  });

  test('en una pausa: no espera a que termine ni vuelve a intentar', async () => {
    const round = scenario([{ status: 503 }]);
    const outcome = round.request();
    await round.timers.advance(100);
    round.abort.abort();

    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(round.timers.pending).toBe(0);
    expect(round.calls).toHaveLength(1);
  });

  test('justo al llegar la respuesta: tampoco avisa', async () => {
    const round = scenario([]);
    let respond = () => {};
    const connector = scenario([], {
      transport: {
        assign: () =>
          new Promise((resolve) => {
            respond = () => resolve({ status: 503, body: null });
          }),
        list: () => Promise.reject(new Error('No se usa.')),
      },
    }).connector;
    const outcome = connector.requestBox(REQUEST, round.observer, round.abort.signal);
    respond();
    // La respuesta ya se resolvió, pero el conector todavía no alcanza a leerla.
    await Promise.resolve();
    round.abort.abort();
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(round.notes).toEqual([{ started: 1, at: 0 }]);
  });

  test('después de terminar no afecta nada', async () => {
    const round = scenario([assigned()]);
    const outcome = round.request();
    await round.timers.advance(LONG);
    await outcome;
    expect(getEventListeners(round.abort.signal, 'abort')).toHaveLength(0);
  });
});

describe('consulta de reservas', () => {
  const other = { paciente_id: 'PAC-1', clave: 'otra', box: 'BOX-1' };
  const own = { paciente_id: REQUEST.patientId, clave: REQUEST.key, box: 'BOX-2' };

  async function lookup(step: Step) {
    const query = scenario([step]);
    const outcome = query.lookup();
    await query.timers.advance(LONG);
    expect(query.calls).toHaveLength(1);
    expect(query.timers.pending).toBe(0);
    return outcome;
  }

  test('encuentra el box de la clave entre las demás', async () => {
    const body = { asignaciones: [other, own] };
    expect(await lookup({ status: 200, body })).toEqual({ kind: 'found', box: 'BOX-2' });
  });

  test('lo encuentra aunque otro elemento sea ilegible', async () => {
    const body = { asignaciones: [null, own] };
    expect(await lookup({ status: 200, body })).toEqual({ kind: 'found', box: 'BOX-2' });
  });

  test.each([
    ['vacía', []],
    ['sin la clave', [other]],
  ])('con la lista %s, no hay box', async (_, asignaciones) => {
    expect(await lookup({ status: 200, body: { asignaciones } })).toEqual({
      kind: 'found',
      box: null,
    });
  });

  test.each([
    ['sin JSON', null],
    ['sin la lista', {}],
    ['con la lista de otro tipo', { asignaciones: 'ninguna' }],
    ['con el box ilegible', { asignaciones: [{ ...own, box: null }] }],
    ['con un elemento nulo', { asignaciones: [other, null] }],
    ['con un elemento sin clave', { asignaciones: [other, { paciente_id: 'PAC-1' }] }],
  ])('200 %s: no concluye que no hay box', async (_, body) => {
    expect(await lookup({ status: 200, body })).toEqual({ kind: 'unavailable' });
  });

  test.each([302, 404, 503])('%d: no disponible', async (status) => {
    const body = { asignaciones: [] };
    expect(await lookup({ status, body })).toEqual({ kind: 'unavailable' });
  });

  test('falla de red: no disponible', async () => {
    expect(await lookup({ error: new Error('ECONNREFUSED') })).toEqual({ kind: 'unavailable' });
  });

  test('tiene el mismo límite de 3 segundos', async () => {
    const body = { asignaciones: [own] };
    expect(await lookup({ after: 2_999, status: 200, body })).toMatchObject({ kind: 'found' });

    const query = scenario(['never']);
    const outcome = query.lookup();
    await query.timers.advance(3_000);
    expect(await outcome).toEqual({ kind: 'unavailable' });
    expect(query.calls[0]?.signal.aborted).toBe(true);
  });

  test('se puede cancelar en curso o antes de empezar', async () => {
    const query = scenario(['never']);
    const outcome = query.lookup();
    query.abort.abort();
    expect(await outcome).toEqual({ kind: 'unavailable' });
    expect(query.timers.pending).toBe(0);

    expect(await query.lookup()).toEqual({ kind: 'unavailable' });
    expect(query.calls).toHaveLength(1);
  });
});
