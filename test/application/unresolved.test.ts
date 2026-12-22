import { describe, expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { arrival, careStart, emptyTurn, time, triage, waiting } from './support.ts';

const alerts = (board: Board, type: string) => board.alertas.filter(({ tipo }) => tipo === type);

describe('un código repetido por otro sistema', () => {
  test('lo de la otra persona no se guarda, y ella queda a la vista con lo que falta', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '07:00', 3));
    const [first] = send(triage('P-llegada', '07:10', 1, 'Q'));
    expect(first).toMatchObject({
      resultado: 'duplicado',
      conflicto: true,
      motivo:
        'No se registró el triage C1 de Q: el código P-llegada ya se usó para la llegada de P. Envíalo otra vez con otro código.',
    });
    expect(board().por_aclarar).toEqual([
      {
        paciente_id: 'Q',
        causa: 'evento_no_registrado',
        categoria: 1,
        desde: time('07:10'),
        eventos: ['P-llegada'],
        mensaje:
          'No se registró el triage C1 de Q, de las 07:10: otro sistema repitió un código. No figura una llegada de Q: regístrala primero, y después el triage C1, con sus horas.',
        visita: null,
        hora_categoria: time('07:10'),
        origen: 'sistema',
      },
    ]);
    expect(alerts(board(), 'por_aclarar')).toMatchObject([{ nivel: 1, paciente_id: 'Q' }]);
    expect(alerts(board(), 'evento_en_conflicto')).toEqual([]);
  });

  test('de una persona conocida dice dónde está; si falta la llegada, pide solo eso', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '07:00', 3), arrival('Q-L', '07:01', 'Q'));
    send(careStart('P-llegada', '07:12', 'P', 'BOX-2'), arrival('P-llegada', '07:13', 'R'));
    send(triage('P-llegada', '07:14', 4, 'Q'));
    expect(board().por_aclarar.map(({ paciente_id, mensaje }) => [paciente_id, mensaje])).toEqual([
      [
        'Q',
        'No se registró el triage C4 de Q, de las 07:14: otro sistema repitió un código. Q espera triage. Si falta, regístralo con esa hora.',
      ],
      [
        'P',
        'No se registró el paso a BOX-2 de P, de las 07:12: otro sistema repitió un código. P está en la cola. Si falta, regístralo con esa hora.',
      ],
      [
        'R',
        'No se registró la llegada de R, de las 07:13: otro sistema repitió un código. No figura una llegada de R: regístrala con esa hora.',
      ],
    ]);
  });

  test('sale cuando se registra ese hecho con la misma hora o una posterior, no una anterior', () => {
    const { send, board } = emptyTurn();
    send(arrival('L', '07:00'), arrival('L', '07:10', 'Q'));
    const names = () => board().por_aclarar.map(({ paciente_id }) => paciente_id);
    expect(names()).toEqual(['Q']);
    // Rechazado por la hora: no cuenta.
    send(arrival('L2', '2027-01-01T00:00', 'Q'));
    expect(names()).toEqual(['Q']);
    send(arrival('L3', '07:10', 'Q'));
    expect(board().por_aclarar).not.toMatchObject([{ causa: 'evento_no_registrado' }]);

    const other = emptyTurn();
    other.send(
      ...waiting('P', '07:00'),
      arrival('Q-L', '06:59', 'Q'),
      arrival('P-llegada', '07:10', 'Q'),
    );
    expect(other.board().por_aclarar).toMatchObject([{ causa: 'evento_no_registrado' }]);
  });

  test('una sola fila por persona, con el triage más urgente y todos los códigos', () => {
    const { send, board } = emptyTurn();
    send(...waiting('P', '07:00'));
    send(
      arrival('P-llegada', '07:20', 'Q'),
      triage('P-llegada', '07:25', 4, 'Q'),
      triage('P-triage', '07:26', 2, 'Q'),
    );
    expect(board().por_aclarar).toMatchObject([
      {
        paciente_id: 'Q',
        categoria: 2,
        desde: time('07:20'),
        hora_categoria: time('07:26'),
        eventos: ['P-llegada', 'P-triage'],
      },
    ]);
  });

  test('entre dos motivos de la misma persona se muestra el más urgente', () => {
    const { send, board } = emptyTurn();
    send(
      ...waiting('P', '07:00'),
      triage('Q-T', '07:05', 4, 'Q'),
      triage('P-llegada', '07:10', 2, 'Q'),
    );
    expect(board().por_aclarar).toMatchObject([
      { paciente_id: 'Q', causa: 'evento_no_registrado', categoria: 2 },
    ]);
    send(triage('Q-T2', '07:11', 1, 'Q'));
    expect(board().por_aclarar).toMatchObject([
      { paciente_id: 'Q', causa: 'falta_llegada', categoria: 1 },
    ]);
  });
});
