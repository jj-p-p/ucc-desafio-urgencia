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

test('«Reintentar» no pierde el foco cuando vuelve la conexión y el aviso se va', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  await board.goOffline();
  await board.connectionNotice().getByRole('button', { name: 'Reintentar' }).focus();
  await board.goOnline();
  await expect(board.queueTitle).toBeFocused();

  await board.openPatient('PAC-104');
  await board.goOffline();
  await board.connectionNotice(board.panel).getByRole('button', { name: 'Reintentar' }).focus();
  await board.goOnline();
  await expect(board.panel.getByRole('heading', { name: 'PAC-104' })).toBeFocused();
});

test('ir a una hora no pierde el foco, tampoco cuando el botón deja de servir', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const morning = board.demo.getByRole('button', { name: 'Ir a las 11:05' });
  await morning.focus();
  await page.keyboard.press('Enter');
  await board.expectTime('11:05');
  await expect(morning).toHaveAttribute('aria-disabled', 'true');
  await expect(morning).toBeFocused();

  // Tras la última hora los botones desaparecen.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await board.expectTime('12:00');
  await expect(board.demo.getByRole('heading', { name: 'Demostración' })).toBeFocused();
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
