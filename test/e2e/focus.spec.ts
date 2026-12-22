import { expect, test } from './support.ts';

test('si la persona con foco sale de la cola, el foco queda en la fila que tomó su lugar', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  const patients = await board.patients();
  const [leaving = '', following = ''] = patients.slice(4, 6);
  await board
    .row(leaving)
    .getByRole('button', { name: `Pedir box para ${leaving}` })
    .focus();
  await turn.startCare(leaving);

  await expect(board.row(leaving)).toHaveCount(0);
  // En la fila y no en su botón: un Enter que ya venía no pide box para otra persona.
  await expect(board.row(following)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(
    board.row(following).getByRole('button', { name: following, exact: true }),
  ).toBeFocused();
  expect((await turn.board()).cola.every((row) => row.asignacion === null)).toBe(true);
});

test('si cambia quien sigue, el foco pasa al título de la tarjeta', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  const [first = '', second = ''] = await board.patients();
  await board.next.getByRole('button', { name: `Pedir box para ${first}` }).focus();
  await turn.startCare(first);

  const title = board.next.getByRole('heading', { name: /^Sigue/ });
  await expect(title).toContainText(second);
  await expect(title).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await turn.board()).cola.every((row) => row.asignacion === null)).toBe(true);
});
