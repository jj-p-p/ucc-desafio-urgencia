import { expect, test } from './support.ts';

const hasFocus = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.activeElement !== document.body);

test('si la persona con foco sale de la cola, el foco queda en la que tomó su lugar', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  const patients = await board.patients();
  const [leaving = '', following = ''] = patients.slice(1, 3);
  const asked = async () => (await turn.board()).cola.every((row) => row.asignacion === null);

  // Con el foco del teclado en la fila, la lista no se mueve hasta que se pide.
  await board
    .row(leaving)
    .getByRole('button', { name: /^Pedir box/ })
    .focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await turn.startCare(leaving);
  const update = page
    .getByRole('button', { name: /^1 cambio sin mostrar\. Actualizar$/ })
    .filter({ visible: true });
  await expect(update).toBeVisible();
  await expect(board.row(leaving)).toBeAttached();
  await update.click();
  await expect(board.row(leaving)).toHaveCount(0);
  expect(await hasFocus(page)).toBe(true);

  // Sin que nadie actúe, el foco pasa al código de quien tomó el lugar y no a un botón.
  await board.code(following).focus();
  await page.evaluate(() => document.activeElement?.matches(':focus-visible'));
  await turn.startCare(following);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  expect(await asked()).toBe(true);
});

test('en Triage, al clasificar a la primera el foco pasa a la siguiente y no a un botón', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  for (const code of ['PAC-901', 'PAC-902']) await turn.post(`/pacientes/${code}/llegada`, {});
  await board.open(turn, 'triage');
  const rows = board.untriaged.locator('[data-row]');
  const [first = '', second = ''] = await rows.evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-row') ?? ''),
  );
  await board.untriaged.getByRole('button', { name: `Registrar triage, ${first}` }).click();
  await board.choose(/C3/);
  await board.dialog.getByRole('button', { name: 'Confirmar C3' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(board.code(second, board.untriaged)).toBeFocused();
  await page.keyboard.press('Enter');
  // Un Enter que ya venía abre un panel, que se cierra: no clasifica a nadie.
  await expect(board.dialog).toHaveAccessibleName(second);
});

test('ir a una hora no pierde el foco, tampoco cuando el botón deja de servir', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const morning = (await board.controls()).getByRole('button', { name: 'Ir a las 11:05' });
  await morning.focus();
  await page.keyboard.press('Enter');
  await board.expectTime('11:05');
  await expect(morning).toHaveAttribute('aria-disabled', 'true');
  await expect(morning).toBeFocused();
});

test('tras confirmar un paso, el foco queda cerca y un segundo Enter no pasa a nadie más', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await turn.setBedSystemDown(true);
  await board.open(turn);
  const [first = '', second = ''] = await board.patients();
  const before = (await turn.board()).en_atencion.length;
  await board
    .row(first)
    .getByRole('button', { name: /^Pasar a un box…/ })
    .click();
  await board.choose(/^BOX-4/);
  await board.dialog.getByRole('button', { name: 'Pasar a BOX-4' }).dblclick();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(board.row(first)).toHaveCount(0);
  await expect(board.code(second)).toBeFocused();
  await page.keyboard.press('Enter');
  const { en_atencion } = await turn.board();
  expect(en_atencion.map(({ paciente_id }) => paciente_id)).toContain(first);
  expect(en_atencion).toHaveLength(before + 1);
});

test('cambiar de vista lleva el foco a su título', async ({ page, board, newTurn }) => {
  await board.open(await newTurn('09:50'));
  for (const view of ['Triage', 'Boxes', 'Historial', 'Cola'] as const) {
    await board.goTo(view);
    await expect(board.title).toBeFocused();
    await expect(page).toHaveTitle(`${view} · Urgencia`);
  }
});
