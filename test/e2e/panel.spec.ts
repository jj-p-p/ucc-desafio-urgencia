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

  await expect(board.dialog).toHaveAccessibleName('PAC-104');
  await expect(board.dialog.locator(':focus')).toHaveCount(1);
  await expect(
    board.dialog.getByRole('heading', { name: `Lugar ${position} de la cola` }),
  ).toBeVisible();
  await expect(board.dialog).toContainText('4 h 5 min');
  await expect(board.dialog).toContainText(/C4 a C3/);
  await expect(board.dialog.getByRole('heading', { name: 'Visita 1: en la cola' })).toBeVisible();
  await expect(board.dialog.getByRole('term').filter({ hasText: 'Triage' }).first()).toBeVisible();
  const history = board.dialog.getByRole('listitem');
  await expect(history.filter({ hasText: 'Subió por espera' })).toHaveCount(1);
  await expect(history.filter({ hasText: 'Cambio de etapa' }).first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(board.code('PAC-104')).toBeFocused();
});

test('sigue abierto y muestra la etapa nueva si la persona sale de la cola', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  await board.openPatient('PAC-221');
  await turn.startCare('PAC-221', 'BOX-7');

  await expect(board.dialog.getByRole('heading', { name: /: en atención/ })).toBeVisible();
  await expect(board.dialog).toContainText('BOX-7');
  await expect(board.dialog.getByRole('heading', { name: /de la cola/ })).toHaveCount(0);

  await board.dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test('un clic en el espacio libre del panel no lo cierra', async ({ page, board, newTurn }) => {
  const turn = await newTurn('09:50');
  await turn.post('/pacientes/PAC-901/llegada', {});
  await board.open(turn, 'triage');
  // Quien solo tiene llegada: su historial es corto y deja espacio debajo.
  await board.code('PAC-901', board.untriaged).click();
  const lastEntry = board.dialog.getByRole('listitem').last();
  await expect(lastEntry).toBeVisible();
  const text = await lastEntry.boundingBox();
  const panel = await board.dialog.boundingBox();
  if (!text || !panel) throw new Error('El panel no está a la vista');
  const y = text.y + text.height + 60;
  expect(y).toBeLessThan(panel.y + panel.height - 90);

  await page.mouse.click(panel.x + panel.width / 2, y);
  // Si el clic lo hubiera cerrado, este botón ya no estaría.
  await board.dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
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
    const entry = await board.dialog.getByRole('listitem').first().locator('.what').boundingBox();
    const panel = await board.dialog.boundingBox();
    if (!entry || !panel) throw new Error('El panel no está a la vista');
    const y = entry.y + entry.height / 2;

    await page.mouse.move(entry.x + 60, y);
    await page.mouse.down();
    await page.mouse.move(entry.x + 10, y);
    await page.mouse.move(panel.x - 100, y, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection()?.toString().length)).toBeGreaterThan(0);
    await expect(board.dialog.getByRole('button', { name: 'Cerrar' })).toBeVisible();

    await page.mouse.click(panel.x - 100, y);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test('las acciones de la fila están en su panel, y lo que se hace se responde ahí mismo', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await turn.setBedSystemDown(true);
  await board.open(turn);
  await board.openPatient('PAC-221');
  await board.dialog.getByRole('button', { name: 'Pedir box' }).click();
  await expect(board.dialog.getByRole('status').first()).toContainText(
    'Se pidió box para PAC-221.',
  );
  await expect(board.dialog.getByRole('button', { name: 'Reintentar' })).toBeVisible();

  await board.dialog.getByRole('button', { name: 'Elegir box' }).click();
  const box = await turn.emptyBox();
  await board.choose(new RegExp(`^${box}`));
  await board.dialog.getByRole('button', { name: `Pasar a ${box}` }).click();
  // Vuelve al panel, que ahora la muestra en atención.
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(board.dialog).toHaveAccessibleName('PAC-221');
  await expect(board.dialog.getByRole('button', { name: 'Alta' })).toBeVisible();
  await expect(board.dialog).toContainText(`PAC-221 pasó a ${box}`);
});
