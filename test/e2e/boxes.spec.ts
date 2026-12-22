import { expect, test } from './support.ts';

/** Las demoras del sistema de camas son al azar: una solicitud puede tomar varias rondas. */
const BOX_TIMEOUT = 25_000;
const ASSIGNED = /BOX-\d+, falta pasar/;

test('pide box para quien sigue y ofrece pasarla ahí, sin sacarla de la cola', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const [first = '', second = ''] = await board.patients();
  await expect(board.now).toContainText(first);
  await board.now.getByRole('button', { name: 'Pedir box' }).click();

  const move = board.now.getByRole('button', { name: /^Pasar a BOX-\d+$/ });
  await expect(move).toBeVisible({ timeout: BOX_TIMEOUT });
  await expect(board.now).toContainText(first);
  await expect(board.row(first)).toContainText(ASSIGNED);
  await expect(board.row(first).getByRole('button', { name: /^Pedir box/ })).toHaveCount(0);
  expect((await board.patients())[0]).toBe(first);
  if (!(await board.isNarrow())) await expect(board.now).toContainText(second);
});

test('con el sistema de camas caído queda pendiente a la vista, y al volver obtiene su box', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const patients = await board.patients();
  const patient = patients[2] ?? '';
  const outage = (await board.controls()).getByRole('switch', { name: 'Simular una caída' });
  await outage.click();
  await expect(outage).toBeChecked();
  if (await board.isNarrow()) await page.keyboard.press('Escape');

  await board
    .row(patient)
    .getByRole('button', { name: `Pedir box, ${patient}` })
    .click();
  await expect(board.row(patient)).toContainText('pendiente de box: camas no contestó');
  await expect(board.strip).toContainText(/Camas (no responde|falla al responder)/);
  expect(await board.patients()).toEqual(patients);
  // Nadie tiene que esperar a que camas vuelva.
  await expect(
    board.row(patient).getByRole('button', { name: `Pasar a un box…, ${patient}` }),
  ).toBeVisible();

  await (await board.controls()).getByRole('switch', { name: 'Simular una caída' }).click();
  await expect(outage).not.toBeChecked();
  if (await board.isNarrow()) await page.keyboard.press('Escape');
  await expect(board.row(patient)).toContainText(ASSIGNED, { timeout: BOX_TIMEOUT });
  await expect(board.strip).not.toContainText(/Camas (no responde|falla al responder)/);
  expect(await board.patients()).toEqual(patients);
});

test('si un reintento de fondo quita el botón con foco, el foco queda en su fila', async ({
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
  await row.getByRole('button', { name: 'Reintentar, PAC-221' }).focus();
  await turn.setBedSystemDown(false);

  await expect(row).toContainText(ASSIGNED, { timeout: BOX_TIMEOUT });
  await expect(row.locator(':focus')).toHaveCount(1);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test('un box reservado que no se usó se avisa en Boxes y se marca como revisado', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  const [first = ''] = (await turn.board()).cola.map(({ paciente_id }) => paciente_id);
  const box = await turn.assign(first);
  const went = box === 'BOX-7' ? 'BOX-8' : 'BOX-7';
  await turn.startCare(first, went);
  await board.open(turn, 'boxes');

  const card = board.page.getByRole('region', { name: box, exact: true });
  await expect(card).toContainText(`${box} sigue a nombre de ${first} en camas`);
  await card.getByRole('button', { name: `Marcar ${box} como revisado` }).click();
  await expect(
    board.page.getByRole('status').filter({ hasText: 'quedó como revisado' }),
  ).toHaveCount(1);
  await expect(board.page.getByRole('button', { name: /^Marcar/ })).toHaveCount(0);
});

test('Boxes muestra los ocho, quién figura en cada uno y desde ahí se registra su salida', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  const figures = (await turn.board()).en_atencion.filter(({ box }) => box === 'BOX-3').length;
  await turn.move('PAC-221', 'BOX-3');
  await board.open(turn, 'boxes');
  const card = board.page.getByRole('region', { name: 'BOX-3', exact: true });
  await expect(card).toContainText(figures === 0 ? 'figura 1' : `figuran ${figures + 1}`);
  await card.getByRole('button', { name: 'Registrar salida, PAC-221' }).click();
  await expect(board.dialog).toContainText('¿Cómo termina la atención de PAC-221 en BOX-3?');
  await board.dialog.getByRole('button', { name: 'Alta' }).click();

  await expect(board.page.getByRole('dialog')).toHaveCount(0);
  await expect(board.page.locator('[data-row="PAC-221"]')).toHaveCount(0);
  expect((await turn.board()).en_atencion.map((row) => row.paciente_id)).not.toContain('PAC-221');
  await expect(board.page.locator('body')).not.toContainText(/\blibres?\b/i);
});
