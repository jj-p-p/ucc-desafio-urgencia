import { expect, test } from './support.ts';

// Varias pruebas miden dónde está el panel: sin animación, la medida no cambia a medio camino.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

test('el panel muestra lugar, etapas e historial, y devuelve el foco al cerrar', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  const position = (await board.patients()).indexOf('PAC-104') + 1;
  await board.openPatient('PAC-104');

  await expect(board.panel).toHaveAccessibleName('PAC-104');
  await expect(board.panel.locator(':focus')).toHaveCount(1);
  await expect(
    board.panel.getByRole('heading', { name: `Lugar ${position} de la cola` }),
  ).toBeVisible();
  await expect(board.panel).toContainText('245 min');
  await expect(board.panel).toContainText('Escalada de C4 a C3');
  await expect(board.panel.getByRole('heading', { name: 'Visita 1: en la cola C3' })).toBeVisible();
  await expect(board.panel.getByRole('term').filter({ hasText: 'Triage' })).toBeVisible();
  const history = board.panel.getByRole('listitem');
  await expect(history.filter({ hasText: 'Escalamiento' })).toHaveCount(1);
  await expect(history.filter({ hasText: 'Cambio de etapa' }).first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(board.panel).toHaveCount(0);
  await expect(
    board.row('PAC-104').getByRole('button', { name: 'PAC-104', exact: true }),
  ).toBeFocused();
});

test('sigue abierto y muestra la etapa nueva si la persona sale de la cola', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  await board.openPatient('PAC-221');
  await turn.startCare('PAC-221', 'BOX-7');

  await expect(board.panel.getByRole('heading', { name: /en atención/ })).toBeVisible();
  await expect(board.panel).toContainText('BOX-7');
  await expect(board.panel.getByRole('heading', { name: /de la cola/ })).toHaveCount(0);

  await board.panel.getByRole('button', { name: 'Cerrar' }).click();
  await expect(board.panel).toHaveCount(0);
  await expect(board.queueTitle).toBeFocused();
});

test('un clic en el espacio libre del panel no lo cierra', async ({ page, board, newTurn }) => {
  await board.open(await newTurn('09:50'));
  // Quien solo tiene llegada: su historial es corto y deja espacio debajo.
  await board.untriaged.getByRole('button', { name: /^PAC-/ }).first().click();
  const lastEntry = board.panel.getByRole('listitem').last();
  await expect(lastEntry).toBeVisible();
  const text = await lastEntry.boundingBox();
  const panel = await board.panel.boundingBox();
  if (!text || !panel) throw new Error('El panel no está a la vista');
  const y = panel.y + panel.height - 20;
  expect(y).toBeGreaterThan(text.y + text.height + 20);

  await page.mouse.click(panel.x + panel.width / 2, y);
  // Si el clic lo hubiera cerrado, este botón ya no estaría.
  await board.panel.getByRole('button', { name: 'Cerrar' }).click();
  await expect(board.panel).toHaveCount(0);
});

test.describe('con ratón', () => {
  test.skip(({ isMobile }) => isMobile, 'En el teléfono el panel ocupa todo el ancho');

  test('seleccionar texto y soltar fuera no cierra el panel; un clic fuera, sí', async ({
    page,
    board,
    newTurn,
  }) => {
    await board.open(await newTurn('09:50'));
    await board.openPatient('PAC-221');
    const entry = await board.panel
      .getByRole('listitem')
      .first()
      .getByRole('paragraph')
      .first()
      .boundingBox();
    const panel = await board.panel.boundingBox();
    if (!entry || !panel) throw new Error('El panel no está a la vista');
    const y = entry.y + entry.height / 2;

    await page.mouse.move(entry.x + 60, y);
    await page.mouse.down();
    await page.mouse.move(entry.x + 10, y);
    await page.mouse.move(panel.x - 100, y, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection()?.toString().length)).toBeGreaterThan(0);
    await expect(board.panel.getByRole('button', { name: 'Cerrar' })).toBeVisible();

    await page.mouse.click(panel.x - 100, y);
    await expect(board.panel).toHaveCount(0);
  });
});
