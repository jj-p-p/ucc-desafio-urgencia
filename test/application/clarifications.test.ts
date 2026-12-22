import { describe, expect, test } from 'vitest';
import {
  alerts,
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

/** Turno en pausa a las 08:00. P (C3) espera desde las 07:00. */
function pausedTurn() {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('P', '07:00'));
  turn.advanceTo('08:00');
  return turn;
}
type Turn = ReturnType<typeof pausedTurn>;

const lastEntry = (turn: Turn) => turn.log().at(-1);

function refusal(turn: Turn, eventos: unknown, patientId = 'P'): string {
  const { version } = turn.board();
  let message = 'se aceptó';
  try {
    turn.clarify(eventos, patientId);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(turn.board().version).toBe(version);
  return message;
}

describe('código repetido', () => {
  /** Llegó alguien más con el código de P, y su triage. */
  function repeatedCode() {
    const turn = pausedTurn();
    turn.send(arrival('L2', '07:30'), triage('T2', '07:32', 1));
    expect(turn.board().por_aclarar).toMatchObject([
      { causa: 'codigo_repetido', categoria: 1, eventos: ['L2', 'T2'] },
    ]);
    return turn;
  }

  test('al decir que es la misma persona sale de la lista, y queda en el historial', () => {
    const turn = repeatedCode();
    expect(turn.clarify(['L2', 'T2'])).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_cola' } },
    });
    expect(turn.board().por_aclarar).toEqual([]);
    expect(alerts(turn.board(), 'por_aclarar')).toEqual([]);
    expect(lastEntry(turn)).toMatchObject({
      tipo: 'aclaracion',
      paciente_id: 'P',
      origen: 'tablero',
      detalle: 'Se aclaró el aviso de P: es la misma persona o ya se registró con otro código.',
    });
    expect(turn.restart().app.board(turn.turnId).por_aclarar).toEqual([]);
  });

  test('repetida ya estaba; si llegó otro evento, el aviso es otro', () => {
    const turn = repeatedCode();
    turn.send(triage('T3', '07:40', 2));
    expect(refusal(turn, ['L2', 'T2'])).toBe(
      'No se aclaró nada: el aviso de P cambió. P está en la cola. Revisa Por aclarar antes de seguir.',
    );
    turn.clarify(['L2', 'T2', 'T3']);
    expect(turn.clarify(['L2', 'T2', 'T3']).isNew).toBe(false);
    expect(turn.clarify(['L2', 'T2']).isNew).toBe(false);
    turn.send(triage('T4', '07:45', 1));
    expect(turn.board().por_aclarar).toMatchObject([
      { causa: 'triage_mas_urgente', eventos: ['T4'] },
    ]);
  });
});

describe('salida informada tras anular su paso', () => {
  /** Aquí se anuló su paso a BOX-1 y otro sistema informó su salida a las 08:10. */
  function closedElsewhere(kind: 'alta' | 'hospitalizacion' = 'alta') {
    const turn = pausedTurn();
    turn.passTo('BOX-1');
    turn.undo(turn.app.patient(turn.turnId, 'P').evento_anulable);
    turn.advanceTo('08:15');
    turn.send({ ...discharge('SALIDA', '08:10'), tipo: kind } as ReturnType<typeof discharge>);
    return turn;
  }

  test.each(['alta', 'hospitalizacion'] as const)('%s: sigue en la cola y por aclarar', (kind) => {
    const turn = closedElsewhere(kind);
    expect(patients(turn.board())).toEqual(['P']);
    expect(turn.board().por_aclarar).toMatchObject([
      {
        causa: 'salida_tras_anular',
        categoria: 3,
        hora_categoria: time('07:00'),
        desde: time('08:10'),
        eventos: ['SALIDA'],
        origen: 'sistema',
        mensaje:
          'Otro sistema informó la salida de P a las 08:10, pero aquí se había anulado su paso a box. Confirma si recibió atención.',
      },
    ]);
  });

  test('si recibió atención, basta registrar su paso con hora: la salida vale sola', () => {
    const turn = closedElsewhere();
    turn.passTo('BOX-1', { hora: time('08:05') });
    expect(turn.board()).toMatchObject({ cola: [], por_aclarar: [], en_atencion: [] });
    expect(turn.app.patient(turn.turnId, 'P').episodios).toMatchObject([
      { etapa: 'alta', hora_cierre: time('08:10') },
    ]);
  });

  test('si sigue esperando, se aclara', () => {
    const turn = closedElsewhere();
    turn.clarify(['SALIDA']);
    expect(turn.board().por_aclarar).toEqual([]);
    expect(patients(turn.board())).toEqual(['P']);
    expect(lastEntry(turn)?.detalle).toBe('Se aclaró el aviso de P: sigue esperando.');
  });

  test('sin un paso anulado en esa espera, una salida rechazada no pide nada', () => {
    const turn = pausedTurn();
    turn.passTo('BOX-1', { hora: time('07:10') });
    turn.undo(turn.app.patient(turn.turnId, 'P').evento_anulable);
    // Esa espera terminó: lo anulado era de la anterior.
    turn.send(careStart('I', '07:20'), discharge('A', '07:30'), ...waitingAgain());
    turn.send(discharge('A2', '08:00'));
    expect(turn.board().por_aclarar).toEqual([]);
  });

  const waitingAgain = () => [arrival('L2', '07:40'), triage('T2', '07:41', 2)];
});

describe('evento que no se registró', () => {
  test('aclarar a una persona no esconde a la otra que llegó con el mismo código', () => {
    const turn = pausedTurn();
    // El código del triage de P llega para X y para Y.
    turn.send(triage('P-triage', '07:10', 2, 'X'), triage('P-triage', '07:20', 1, 'Y'));
    const rows = () => turn.board().por_aclarar.map(({ paciente_id }) => paciente_id);
    expect(rows()).toEqual(['Y', 'X']);
    turn.clarify(['P-triage'], 'X');
    expect(rows()).toEqual(['Y']);
    expect(lastEntry(turn)?.detalle).toBe(
      'Se aclaró el aviso de X por un evento que no se registró.',
    );
  });

  test('ni a quien tiene rechazado ese mismo evento', () => {
    const turn = pausedTurn();
    turn.send(triage('EV', '07:30', 1), triage('EV', '07:35', 2, 'X'));
    turn.clarify(['EV'], 'X');
    expect(turn.board().por_aclarar).toMatchObject([
      { paciente_id: 'P', causa: 'triage_mas_urgente' },
    ]);
  });
});

describe('lo que no se aclara a mano', () => {
  test('un caso que termina solo cuando llega lo que falta', () => {
    const turn = pausedTurn();
    turn.send(triage('T2', '07:30', 1), triage('SOLO', '07:30', 2, 'X'));
    expect(refusal(turn, ['T2'])).toContain('el aviso de P cambió');
    expect(refusal(turn, ['SOLO'], 'X')).toBe(
      'No se aclaró nada: el aviso de X cambió. No figura una llegada de X. Revisa Por aclarar antes de seguir.',
    );
    expect(errorCode(() => turn.clarify(['T2']))).toBe('estado_no_permite');
  });

  test.each([undefined, 'EV-1', [], [3]])('una lista mal escrita: %j', (eventos) => {
    const turn = pausedTurn();
    expect(errorCode(() => turn.clarify(eventos))).toBe('solicitud_invalida');
  });
});
