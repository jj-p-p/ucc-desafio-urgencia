import { BOX_TIMEOUT, expect, test } from './support.ts';

test('un clic pide el box y otro pasa a la persona, que se va sola de la lista', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  const [first = '', second = ''] = await board.patients();
  const row = board.row(first);
  await expect(row).toContainText('Sigue');
  await row.getByRole('button', { name: `Pedir box, ${first}` }).click();
  // Pedir box no la saca de la cola ni le quita el lugar.
  expect((await board.patients())[0]).toBe(first);
  await row.getByRole('button', { name: /^Pasar a BOX-\d+,/ }).click({ timeout: BOX_TIMEOUT });

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toContainText(/Pasó a BOX-\d+/);
  await expect(board.row(second)).toContainText('Sigue');
  await expect(row).toHaveCount(0, { timeout: 10_000 });
  expect((await turn.board()).en_atencion.map((care) => care.paciente_id)).toContain(first);
});

test('con el sistema de camas caído queda pendiente a la vista, y al volver obtiene su box', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const patients = await board.patients();
  const patient = patients[2] ?? '';
  const row = board.row(patient);
  const outage = (await board.controls()).getByRole('switch', { name: 'Simular una caída' });
  await outage.click();
  await expect(outage).toBeChecked();
  if (await board.isNarrow()) await page.keyboard.press('Escape');

  await row.getByRole('button', { name: `Pedir box, ${patient}` }).click();
  await expect(row).toContainText('pendiente de box');
  expect(await board.patients()).toEqual(patients);
  // Nadie tiene que esperar a que camas vuelva.
  await expect(row.getByRole('button', { name: `Elegir box, ${patient}` })).toBeEnabled();

  await (await board.controls()).getByRole('switch', { name: 'Simular una caída' }).click();
  await expect(outage).not.toBeChecked();
  if (await board.isNarrow()) await page.keyboard.press('Escape');
  await expect(row).not.toContainText('pendiente de box', { timeout: BOX_TIMEOUT });
  await expect(row.locator('[data-step]')).toHaveText(/^(Pasar a|Espera) BOX-\d+$/);
  expect(await board.patients()).toEqual(patients);
});

test('si la respuesta de camas cambia el botón con foco, el foco queda en su fila', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-221');
  await board.open(turn);
  const row = board.row('PAC-221');
  await expect(row).toContainText('pendiente de box');
  await row.getByRole('button', { name: 'Elegir box, PAC-221' }).focus();
  await turn.setBedSystemDown(false);

  await expect(row).not.toContainText('pendiente de box', { timeout: BOX_TIMEOUT });
  await expect(row.locator(':focus')).toHaveCount(1);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test('en «En atención», un clic registra el alta y el box queda vacío', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await turn.receive('PAC-900', 3);
  const box = await turn.emptyBox();
  await turn.move('PAC-900', box);
  await board.open(turn, 'boxes');
  await expect(board.page.locator('[data-card]')).toHaveCount(8);
  const card = board.page.getByRole('region', { name: box, exact: true });
  await expect(card).toContainText('PAC-900');
  await card.getByRole('button', { name: 'Alta, PAC-900' }).click();

  await expect(card).toContainText('PAC-900 salió');
  await expect(card.getByRole('button', { name: 'Alta, PAC-900' })).toHaveCount(0);
  await expect(card).toContainText('Vacío');
  expect((await turn.board()).en_atencion.map((row) => row.paciente_id)).not.toContain('PAC-900');
});

test('la respuesta de una acción queda en su vista y se va sola', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await turn.receive('PAC-900', 3);
  await turn.move('PAC-900', await turn.emptyBox());
  await board.open(turn);
  await board.goTo('En atención');
  await page.getByRole('button', { name: 'Alta, PAC-900' }).click();
  await page.getByRole('button', { name: 'Deshacer, PAC-900' }).click();
  const receipt = page.getByText(/^Se anuló la salida de/);
  await expect(receipt).toBeVisible();

  await page.goBack();
  await expect(board.title).toHaveText('Cola');
  await expect(receipt).toHaveCount(0);
  await page.goForward();
  await expect(receipt).toBeVisible();
  await expect(receipt).toHaveCount(0, { timeout: 20_000 });
});

test('con los ocho boxes en uso nadie pasa por error: se espera el suyo, y al salir se ofrece', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn(undefined, { datos: 'vacio', inicio: '2026-12-16T08:00' });
  for (let number = 1; number <= 8; number += 1) {
    await turn.receive(`PAC-96${number}`, 3);
    await turn.move(`PAC-96${number}`, `BOX-${number}`);
  }
  await turn.receive('PAC-900', 3);
  const box = await turn.assign('PAC-900');
  await board.open(turn);
  const step = board.row('PAC-900').locator('[data-step]');
  await expect(step).toHaveText(`Espera ${box}`);
  await expect(step).toHaveAttribute('aria-disabled', 'true');
  await expect(board.row('PAC-900')).toContainText(`${box} lo usa PAC-96${box.at(-1)}`);

  await board.goTo('En atención');
  await board.page.getByRole('button', { name: `Alta, PAC-96${box.at(-1)}` }).click();
  await board.goTo('Cola');
  await expect(step).toHaveText(`Pasar a ${box}`);
});
