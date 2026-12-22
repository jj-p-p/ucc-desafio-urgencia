import { describe, expect, test } from 'vitest';
import {
  alerts,
  careStart,
  discharge,
  emptyTurn,
  errorCode,
  time,
  triage,
  waiting,
} from './support.ts';

/** Turno en pausa a las 08:00. Q (C3) espera desde las 07:00 y P (C4), desde las 07:20. */
function pausedTurn() {
  const turn = emptyTurn();
  turn.app.controlClock(turn.turnId, { accion: 'pausar' });
  turn.send(...waiting('Q', '07:00'), ...waiting('P', '07:20', 4));
  turn.advanceTo('08:00');
  return turn;
}
type Turn = ReturnType<typeof pausedTurn>;

function refusal(turn: Turn, order: () => unknown): string {
  const { version } = turn.board();
  let message = 'se aceptó';
  try {
    order();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(errorCode(order)).toBe('estado_no_permite');
  expect(turn.board().version).toBe(version);
  return message;
}

describe('empeoró mientras esperaba', () => {
  test('queda por aclarar con su hora, y su fila no cambia', () => {
    const turn = pausedTurn();
    const { cola } = turn.board();
    expect(turn.worsen(1)).toMatchObject({
      isNew: true,
      response: { episodio: { etapa: 'en_cola', categoria_triage: 4 } },
    });
    const board = turn.board();
    expect(board.cola).toEqual(cola);
    const [row] = board.por_aclarar;
    expect(row).toMatchObject({
      paciente_id: 'P',
      causa: 'triage_mas_urgente',
      categoria: 1,
      hora_categoria: time('08:00'),
      origen: 'tablero',
      mensaje:
        'P empeoró a las 08:00: ahora sería C1. Su lugar en la cola no cambió: sigue como C4. Avisa al equipo y elige un box.',
    });
    expect(alerts(board, 'por_aclarar')).toMatchObject([{ nivel: 1 }]);
  });

  test('en el historial y en lo recibido no se lee como una falla', () => {
    const turn = pausedTurn();
    turn.worsen(1);
    const text = 'P empeoró a las 08:00: ahora sería C1. Su lugar en la cola no cambió.';
    expect(turn.log().at(-1)?.detalle).toBe(`tablero-orden-1-1: ${text}`);
    expect(turn.board().eventos_recientes[0]?.vigente.motivo).toBe(text);
  });

  test('dos veces: manda la más urgente, en una sola fila', () => {
    const turn = pausedTurn();
    turn.worsen(3, { hora: time('07:40') });
    turn.worsen(2, { hora: time('07:50') });
    expect(turn.board().por_aclarar).toMatchObject([
      { categoria: 2, desde: time('07:40'), hora_categoria: time('07:50') },
    ]);
    expect(refusal(turn, () => turn.worsen(3))).toBe(
      'No se cambió nada: ya se registró que P empeoró a las 07:50 y ahora sería C2. Sigue en la cola. Avisa al equipo y elige un box.',
    );
    expect(turn.worsen(2).isNew).toBe(false);
    expect(turn.worsen(2, { hora: time('07:50') }).isNew).toBe(false);
    expect(refusal(turn, () => turn.worsen(2, { hora: time('07:55') }))).toContain(
      'ya se registró',
    );
  });

  test('si se registró por error se anula, y vuelve a valer el anterior', () => {
    const turn = pausedTurn();
    turn.worsen(3, { hora: time('07:40') });
    turn.worsen(1, { hora: time('07:50') });
    const last = () => turn.board().por_aclarar[0]?.eventos.at(-1);
    const wrong = last();
    expect(turn.undo(wrong).isNew).toBe(true);
    expect(turn.board().por_aclarar).toMatchObject([{ categoria: 3 }]);
    expect(turn.log().findLast(({ tipo }) => tipo === 'anulacion')?.detalle).toBe(
      'Se anuló que P empeoró a las 07:50.',
    );
    expect(turn.undo(wrong).isNew).toBe(false);
    // También uno que no es el último, y con box pedido: no toca su triage.
    turn.app.requestBox(turn.turnId, 'P');
    expect(turn.undo(last()).isNew).toBe(true);
    expect(turn.board().por_aclarar).toEqual([]);
    turn.worsen(1);
    expect(refusal(turn, () => turn.undo(wrong))).toContain('ya se había anulado o corregido');
  });

  test('termina al pasar a un box o al corregir su categoría a una igual', () => {
    const turn = pausedTurn();
    turn.worsen(1);
    turn.passTo('BOX-1');
    expect(turn.board().por_aclarar).toEqual([]);
    turn.arrive('NUEVA');
    turn.classify(4, {}, 'NUEVA');
    turn.advanceTo('08:05');
    turn.worsen(2, {}, 'NUEVA');
    const { evento_anulable: corrige } = turn.app.patient(turn.turnId, 'NUEVA');
    turn.classify(2, { corrige }, 'NUEVA');
    expect(turn.board().por_aclarar).toEqual([]);
  });
});

describe('lo que no se registra como empeorar', () => {
  test('una categoría que no es más urgente que su triage', () => {
    const turn = pausedTurn();
    for (const category of [4, 5] as const) {
      expect(refusal(turn, () => turn.worsen(category))).toBe(
        `No se registró que P empeoró: C${category} no es más urgente que su triage, C4. Sigue en la cola. Si el triage se anotó mal, usa Cambiar categoría.`,
      );
    }
  });

  test('en el minuto de su triage o antes', () => {
    const turn = pausedTurn();
    expect(refusal(turn, () => turn.worsen(1, { hora: time('07:20') }))).toBe(
      'No se registró que P empeoró: su triage C4 también es de las 07:20. Sigue en la cola. Si empeoró, avisa al equipo y elige un box ahora. Si se anotó mal, usa Cambiar categoría.',
    );
    expect(refusal(turn, () => turn.worsen(1, { hora: time('07:19') }))).toContain(
      'lo último registrado es de las 07:20',
    );
    expect(turn.worsen(1, { hora: time('07:21') }).isNew).toBe(true);
  });

  test('quien no está en la cola', () => {
    const turn = pausedTurn();
    turn.arrive('NUEVA');
    expect(refusal(turn, () => turn.worsen(1, {}, 'NUEVA'))).toBe(
      'No se registró que NUEVA empeoró: todavía no tiene triage. Registra su triage ahora.',
    );
    turn.send(careStart('I', '07:50', 'P', 'BOX-3'));
    expect(refusal(turn, () => turn.worsen(1))).toBe(
      'No se registró que P empeoró: está en BOX-3 desde las 07:50. Avisa ahora al equipo de ese box.',
    );
    turn.send(discharge('A', '07:55'));
    expect(refusal(turn, () => turn.worsen(1))).toBe(
      'No se registró que P empeoró: ya salió a las 07:55. Si volvió, registra su llegada.',
    );
  });

  test('con el turno terminado, salvo que ocurriera antes', () => {
    const turn = pausedTurn();
    turn.send(triage('EXTERNO', '07:50', 3));
    turn.advanceTo('2026-12-17T06:00');
    expect(turn.board().por_aclarar[0]?.mensaje).toBe(
      'P sigue como C4: el triage C3 de las 07:50 del 16-12 no cambió nada. Ve a verla: si empeoró, avisa ahora al equipo y extiende el turno para elegir un box.',
    );
    expect(refusal(turn, () => turn.worsen(1))).toBe(
      'No se registró que P empeoró: el turno terminó a las 06:00. Avisa ahora al equipo, extiende el turno y regístralo.',
    );
    turn.worsen(1, { hora: '2026-12-17T05:59' });
    expect(turn.board().por_aclarar[0]?.mensaje).toBe(
      'P empeoró a las 05:59: ahora sería C1. El turno terminó: avisa ahora al equipo y extiende el turno para elegir un box.',
    );
  });

  test('junto con una corrección, con una marca vieja o mal escrito', () => {
    const turn = pausedTurn();
    expect(errorCode(() => turn.worsen(1, { corrige: 'P-triage' }))).toBe('solicitud_invalida');
    expect(errorCode(() => turn.worsen(1, { empeoro: 'sí' }))).toBe('solicitud_invalida');
    expect(errorCode(() => turn.worsen(1, { categoria: undefined }))).toBe('solicitud_invalida');
    expect(refusal(turn, () => turn.worsen(1, { visita: 'P-llegada:1' }))).toContain(
      'los datos de P cambiaron',
    );
    // `empeoro: false` es un triage normal.
    expect(refusal(turn, () => turn.worsen(1, { empeoro: false }))).toContain('ya tiene triage C4');
  });
});
