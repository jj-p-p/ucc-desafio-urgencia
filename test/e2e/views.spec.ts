import type { Locator } from '@playwright/test';
import { expect, test } from './support.ts';

const VIEWS = [
  ['cola', 'Cola'],
  ['triage', 'Triage'],
  ['boxes', 'Boxes'],
  ['historial', 'Historial'],
] as const;

test('cada dirección abre su vista, recargar la conserva y «Atrás» vuelve', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  for (const [view, name] of VIEWS) {
    await page.goto(`/?vista=${view}#turno=${turn.id}`);
    await expect(board.title).toHaveText(name);
    // El código del turno se retira de la dirección; la vista queda.
    const url = new URL(page.url());
    expect(url.hash).toBe('');
    expect(url.searchParams.get('vista')).toBe(view);
    await expect(board.tab(name)).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(board.title).toHaveText(name);
  }
  await page.goto('/');
  await board.goTo('Triage');
  await board.goTo('Boxes');
  await page.goBack();
  await expect(board.title).toHaveText('Triage');
  await page.goBack();
  await expect(board.title).toHaveText('Cola');
  await page.goForward();
  await expect(board.title).toHaveText('Triage');
});

test('una vista desconocida abre la cola', async ({ board, newTurn }) => {
  await board.open(await newTurn('09:50'), 'xyz');
  await expect(board.title).toHaveText('Cola');
});

test('la lista vuelve a donde estaba al regresar a su vista', async ({ page, board, newTurn }) => {
  await board.open(await newTurn('17:14'));
  const list = page.getByRole('region', { name: 'Lista de la cola' });
  await list.evaluate((element) => element.scrollTo(0, 600));
  await board.goTo('Boxes');
  await board.goTo('Cola');
  expect(await list.evaluate((element) => Math.round(element.scrollTop))).toBe(600);
});

test('el tema elegido cambia los colores y se recuerda', async ({ page, board, newTurn }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await board.open(await newTurn('07:00'));
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();

  const more = await board.openMore();
  await more.getByRole('button', { name: 'Tema: sistema' }).click();
  expect(await background()).toBe(light);
  await more.getByRole('button', { name: 'Tema: claro' }).click();
  await expect(more.getByRole('button', { name: 'Tema: oscuro' })).toBeVisible();
  const dark = await background();
  expect(dark).not.toBe(light);

  await page.reload();
  await expect(board.title).toBeAttached();
  expect(await background()).toBe(dark);
  await (await board.openMore()).getByRole('button', { name: 'Tema: oscuro' }).click();
  expect(await background()).toBe(light);
});

test('«Más» abre la pantalla del personal en otra pestaña, con letra más grande que la cola', async ({
  context,
  board,
  newTurn,
  isMobile,
}) => {
  await board.open(await newTurn('09:50'));
  const [first = ''] = await board.patients();
  const letter = (code: Locator) =>
    code.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  const inQueue = await letter(board.code(first));
  const more = await board.openMore();
  const opening = context.waitForEvent('page');
  await more.getByRole('link', { name: 'Abrir pantalla del personal' }).click();
  const wall = await opening;
  await expect(wall.getByText('Solo para zona de personal')).toBeVisible();
  await expect(wall.getByRole('button')).toHaveCount(0);
  // Un teléfono no es una pared: ahí solo importa que quepa.
  if (!isMobile) {
    const onWall = await letter(wall.getByText(first, { exact: true }).first());
    expect(onWall).toBeGreaterThan(inQueue * 1.5);
  }
});

test('las métricas muestran las cifras de la jornada y siguen al turno', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn, 'historial');
  await page.goto('/?vista=historial&seccion=metricas');
  const fact = (label: string) =>
    page.getByRole('term').filter({ hasText: label }).locator('xpath=following-sibling::dd');
  await expect(fact('Eventos recibidos')).not.toHaveText('161');

  // Hasta las 12:00 la jornada tiene 161 eventos: 152 aceptados, 5 repetidos y 4 rechazados.
  await turn.advance('12:00');
  await expect(fact('Eventos recibidos')).toHaveText('161');
  await expect(fact('Aceptados, repetidos, rechazados')).toHaveText('152, 5, 4');

  const { esperas, escalamientos } = await turn.metrics();
  await expect(fact('Subieron por espera')).toHaveText(String(escalamientos));
  const table = page.getByRole('table', { name: /^Espera desde el triage/ });
  for (const [index, row] of esperas.entries()) {
    const cells = table.locator('tbody tr').nth(index).getByRole('cell');
    await expect(cells).toHaveCount(6);
    await expect(cells.nth(0)).toHaveText(String(row.atendidos));
    await expect(cells.nth(1)).toHaveText(String(row.atendidos_fuera_de_objetivo));
    await expect(cells.nth(2)).toHaveText(
      row.espera_mediana_min === null ? 'Sin datos' : /\d+ min|\d h/,
    );
    await expect(cells.nth(4)).toHaveText(String(row.esperando));
    await expect(cells.nth(5)).toHaveText(String(row.excedidos_esperando));
  }
});
