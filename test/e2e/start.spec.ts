import { DAY, expect, test } from './support.ts';

const EXAMPLE = { name: 'Ver la jornada de ejemplo' };

test('abre la jornada de ejemplo, en pausa y con el foco en la cola', async ({ page, board }) => {
  await page.goto('/');
  await page.getByRole('button', EXAMPLE).click();

  await board.expectTime('06:00');
  await expect(board.header).toContainText('En pausa');
  await expect(board.header).toContainText('Prototipo con datos ficticios');
  await expect(board.title).toBeFocused();
  await expect(page.getByRole('main').getByRole('button', { name: 'Reproducir' })).toBeInViewport();
});

test('el inicio explica las cuatro señales del tablero', async ({ page }) => {
  await page.goto('/');
  const legend = page.getByRole('region', { name: 'Qué vas a ver' });
  await expect(legend.getByRole('listitem')).toHaveText([
    /Sigue/,
    /Excedida, \+31 min/,
    /subió por espera/i,
    /pendiente de box/i,
  ]);
});

test('la semilla elegida en el inicio es la del sistema de camas', async ({ page, board }) => {
  await page.goto('/');
  await page.getByText('Repetir las mismas fallas del sistema de camas').click();
  await page.getByLabel('Semilla, opcional').fill('4821');
  await page.getByRole('button', EXAMPLE).click();
  await expect(await board.tools()).toContainText('Semilla 4821.');
});

test('si el turno no se puede abrir, lo dice y se puede volver a intentar', async ({
  page,
  board,
}) => {
  await page.goto('/');
  const start = page.getByRole('button', EXAMPLE);
  await expect(start).toBeVisible();
  await page.context().setOffline(true);
  await start.click();
  await expect(page.getByRole('alert')).toContainText('No hay conexión.');
  await expect(start).toBeFocused();

  await page.context().setOffline(false);
  await start.click();
  await board.expectTime('06:00');
});

test('abre un turno vacío a la hora indicada, que avanza a hora real', async ({ page, board }) => {
  await page.goto('/');
  await page.getByText('Cargar tus propios eventos').click();
  await page.getByLabel('Inicio del turno').fill(`${DAY}T20:00`);
  await page.getByRole('button', { name: 'Abrir para cargar' }).click();

  await board.expectTime('20:00');
  await expect(board.header).toContainText('Hora real');
  await expect(board.now.getByText('Nadie en la cola.')).toBeVisible();
});

test('empezar otro turno dice quiénes quedan, y permite arrepentirse', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.header.getByRole('button', { name: /Este turno/ }).click();
  await board.dialog.getByRole('button', { name: 'Abrir un turno nuevo' }).click();
  await expect(board.dialog).toContainText(/siguen? en este turno y no aparecerán? en el nuevo/);
  await board.dialog.getByRole('button', { name: 'Abrir un turno nuevo' }).click();
  await expect(board.startTitle).toBeFocused();

  const back = page.getByRole('button', { name: 'Volver al turno abierto' });
  await expect(back).toBeInViewport();
  await back.click();
  await expect(board.title).toBeFocused();
  await board.expectTime('07:00');
});

test('si el turno se elimina mientras se mira, lo dice y ofrece abrir otro', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  await board.rows.first().getByRole('button', { name: /^PAC-/ }).first().focus();
  await turn.remove();

  const lost = page.getByRole('status').filter({ hasText: 'No encontramos el turno' });
  await expect(lost).toBeVisible();
  await expect(board.startTitle).toBeFocused();

  await page.getByRole('button', EXAMPLE).click();
  await board.expectTime('06:00');
  await expect(lost).toHaveCount(0);
});

test('un enlace a un turno que ya no está lleva al inicio con el aviso', async ({
  page,
  newTurn,
}) => {
  const turn = await newTurn();
  await turn.remove();
  await page.goto(`/#turno=${turn.id}`);
  await expect(page.getByText('No encontramos el turno')).toBeVisible();
  await expect(page.getByRole('button', EXAMPLE)).toBeVisible();
});
