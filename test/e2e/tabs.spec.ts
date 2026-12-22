import { BoardPage, expect, test } from './support.ts';

test('al recargar vuelve al mismo turno, sin dejar su código en la dirección', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const patients = await board.patients();
  expect(new URL(page.url()).hash).toBe('');
  await page.reload();
  await board.expectTime('09:50');
  expect(await board.patients()).toEqual(patients);
});

test('dos pestañas con turnos distintos conservan cada una el suyo al recargar', async ({
  context,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const other = new BoardPage(await context.newPage());
  await other.open(await newTurn('11:05'));

  await board.page.reload();
  await board.expectTime('07:00');
  await other.page.reload();
  await other.expectTime('11:05');
});

test('el mismo turno en otra pantalla se actualiza en ambas', async ({
  context,
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  await board.header.getByRole('button', { name: /Este turno/ }).click();
  const opening = context.waitForEvent('page');
  await board.dialog.getByRole('link', { name: 'Abrir en otra pantalla' }).click();
  await page.keyboard.press('Escape');
  const other = new BoardPage(await opening);
  await other.expectTime('09:50');

  await (await other.controls()).getByRole('button', { name: 'Ir a las 11:05' }).click();
  await board.expectTime('11:05');
  await expect(board.row('PAC-103')).toBeAttached();
});
