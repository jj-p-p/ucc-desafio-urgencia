import { DAY, expect, test } from './support.ts';

test('abre la jornada de ejemplo, en pausa y con el foco en la cola', async ({ page, board }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Abrir la jornada' }).click();

  await board.expectTime('06:00');
  await expect(board.header).toContainText('Reloj en pausa');
  await expect(board.header).toContainText('Prototipo con datos ficticios');
  await expect(board.queueTitle).toBeFocused();
  await board.page.getByRole('link', { name: 'Demostración' }).click();
  await expect(board.page.getByRole('button', { name: 'Reproducir' })).toBeInViewport();
});

test('el inicio explica las cuatro señales del tablero', async ({ page }) => {
  await page.goto('/');
  const legend = page.getByRole('region', { name: 'Qué vas a ver' });
  await expect(legend.getByRole('term')).toHaveText([
    /Quién sigue/,
    /Excedido por/,
    /Escalada de C4 a C3/,
    /Pendiente de box/,
  ]);
});

test('la semilla elegida en el inicio es la del sistema de camas', async ({ page, board }) => {
  await page.goto('/');
  await page.getByText('Repetir las mismas fallas del sistema de camas').click();
  await page.getByLabel('Semilla, opcional').fill('4821');
  await page.getByRole('button', { name: 'Abrir la jornada' }).click();
  await expect(board.demo).toContainText('Semilla 4821.');
});

test('si el turno no se puede abrir, lo dice y se puede volver a intentar', async ({
  page,
  board,
}) => {
  await page.goto('/');
  await page.context().setOffline(true);
  const start = page.getByRole('button', { name: 'Abrir la jornada' });
  await start.click();
  await expect(page.getByRole('alert')).toHaveText('No hay conexión con el servicio.');
  await expect(start).toBeFocused();

  await page.context().setOffline(false);
  await start.click();
  await board.expectTime('06:00');
});

test('abre un turno vacío a la hora indicada, que avanza a hora real', async ({ page, board }) => {
  await page.goto('/');
  await page.getByLabel('Inicio del turno').fill(`${DAY}T20:00`);
  await page.getByRole('button', { name: 'Abrir turno vacío' }).click();

  await board.expectTime('20:00');
  await expect(board.header).toContainText('Hora real');
  await expect(page.getByText('No hay personas en la cola.', { exact: true })).toBeVisible();
});

test('empezar otro turno permite arrepentirse y volver al que estaba abierto', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.unfold('Este turno');
  await page.getByRole('button', { name: 'Empezar otro turno' }).click();
  await expect(board.startTitle).toBeFocused();

  const back = page.getByRole('button', { name: 'Volver al turno abierto' });
  await expect(back).toBeInViewport();
  await back.click();
  await expect(board.queueTitle).toBeFocused();
  await board.expectTime('07:00');
});

test('si el turno vence mientras se mira, lo dice y ofrece abrir otro', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  await board.rows.first().getByRole('button', { name: /^PAC-/ }).focus();
  await turn.remove();

  await expect(
    page.getByRole('status').filter({ hasText: 'Ese turno ya no existe.' }),
  ).toBeVisible();
  await expect(board.startTitle).toBeFocused();

  await page.getByRole('button', { name: 'Abrir la jornada' }).click();
  await board.expectTime('06:00');
  await expect(page.getByText('Ese turno ya no existe.')).toHaveCount(0);
});

test('un enlace a un turno vencido lleva al inicio con el aviso', async ({ page, newTurn }) => {
  const turn = await newTurn();
  await turn.remove();
  await page.goto(`/#turno=${turn.id}`);
  await expect(page.getByText('Ese turno ya no existe.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir la jornada' })).toBeVisible();
});
