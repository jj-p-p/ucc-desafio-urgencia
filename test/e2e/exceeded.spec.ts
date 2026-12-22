import type { Board } from '../../src/contract.ts';
import { expect, test } from './support.ts';

/** Cuántas personas nombra la lista antes de abrirla. */
const SHOWN = 12;

const late = ({ cola }: Board) => cola.filter((row) => row.excedido_min > 0);

test('nombra a los excedidos en el orden de la cola, con su exceso', async ({ board, newTurn }) => {
  const turn = await newTurn('10:22');
  await board.open(turn);
  const expected = late(await turn.board());
  expect(expected.length).toBeGreaterThan(1);
  expect(expected.length).toBeLessThanOrEqual(SHOWN);

  await expect(board.exceeded).toHaveAccessibleName(`Excedidos ${expected.length}`);
  await expect(board.exceeded.getByRole('listitem')).toHaveText(
    expected.map((row) => new RegExp(`${row.paciente_id}.*\\+${row.excedido_min} min$`)),
  );
  await expect(board.exceeded.getByRole('button', { name: /^Ver/ })).toHaveCount(0);
  // Es la segunda pregunta: se responde sin desplazar la página.
  await expect(board.exceeded).toBeInViewport();
});

test('con más de doce, «Ver los N» los abre todos y «Ver menos» vuelve', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const expected = late(await turn.board()).map((row) => row.paciente_id);
  const names = () => board.exceeded.getByRole('button', { name: /^PAC-/ }).allInnerTexts();
  expect(expected.length).toBeGreaterThan(SHOWN);
  expect(await names()).toEqual(expected.slice(0, SHOWN));

  const more = board.exceeded.getByRole('button', { name: `Ver los ${expected.length}` });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.focus();
  await page.keyboard.press('Enter');
  const less = board.exceeded.getByRole('button', { name: 'Ver menos' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  await expect(less).toBeFocused();
  expect(await names()).toEqual(expected);

  await page.keyboard.press('Enter');
  await expect(more).toBeFocused();
  expect(await names()).toEqual(expected.slice(0, SHOWN));
});

test('un código abre su panel, y al cerrarlo el foco vuelve a la lista', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  const code = board.exceeded.getByRole('button', { name: 'PAC-104', exact: true });
  await code.click();
  await expect(board.panel).toHaveAccessibleName('PAC-104');
  await expect(board.panel).toContainText('245 min');
  await page.keyboard.press('Escape');
  await expect(board.panel).toHaveCount(0);
  await expect(code).toBeFocused();
});

test('si la persona con foco sale de la cola, el foco queda en el título de la lista', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const before = late(await turn.board());
  const leaving = before[2]?.paciente_id ?? '';
  const code = board.exceeded.getByRole('button', { name: leaving, exact: true });
  await code.focus();
  await turn.startCare(leaving);

  await expect(code).toHaveCount(0);
  const title = board.exceeded.getByRole('heading');
  await expect(title).toBeFocused();
  await expect(title).toHaveText(`Excedidos ${before.length - 1}`);
  // Un Enter que ya venía no abre a otra persona.
  await page.keyboard.press('Enter');
  await expect(board.panel).toHaveCount(0);
});

test('sin excedidos lo dice, y aparecen solos cuando a alguien se le pasa el tiempo', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:20');
  await board.open(turn);
  expect(late(await turn.board())).toEqual([]);
  await expect(board.exceeded).toHaveAccessibleName('Excedidos 0');
  await expect(board.exceeded).toContainText('Nadie ha pasado su tiempo objetivo.');

  const [first] = late(await turn.advance('08:00'));
  await expect(board.exceeded).toContainText(first?.paciente_id ?? 'alguien excedido');
  await expect(board.exceeded).not.toContainText('Nadie');
});
