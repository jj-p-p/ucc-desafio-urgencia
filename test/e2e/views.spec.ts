import { expect, test } from './support.ts';

test('el tema elegido cambia los colores y se recuerda', async ({ page, board, newTurn }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await board.open(await newTurn('07:00'));
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();

  await board.header.getByRole('button', { name: 'Tema: sistema' }).click();
  expect(await background()).toBe(light);
  await board.header.getByRole('button', { name: 'Tema: claro' }).click();
  await expect(board.header.getByRole('button', { name: 'Tema: oscuro' })).toBeVisible();
  const dark = await background();
  expect(dark).not.toBe(light);

  await page.reload();
  await expect(board.header.getByRole('button', { name: 'Tema: oscuro' })).toBeVisible();
  expect(await background()).toBe(dark);

  await board.header.getByRole('button', { name: 'Tema: oscuro' }).click();
  expect(await background()).toBe(light);
});

test('la vista de sala agranda la cola, oculta los controles y se recuerda', async ({
  page,
  board,
  newTurn,
  isMobile,
}) => {
  await board.open(await newTurn('09:50'));
  const patients = await board.patients();
  const name = board.row(patients[0] ?? '').getByRole('rowheader');
  const size = () => name.evaluate((cell) => Number.parseFloat(getComputedStyle(cell).fontSize));
  const normal = await size();
  const room = board.header.getByRole('button', { name: 'Vista de sala' });
  await room.click();

  await expect(room).toHaveAttribute('aria-pressed', 'true');
  await expect(board.demo).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Pedir box/ })).toHaveCount(0);
  // En un teléfono lo agrandado no cabe: solo oculta los controles.
  if (isMobile) expect(await size()).toBe(normal);
  else expect(await size()).toBeGreaterThan(normal);
  expect(await board.patients()).toEqual(patients);

  await page.reload();
  await expect(room).toHaveAttribute('aria-pressed', 'true');
  await expect(board.demo).toHaveCount(0);

  await room.click();
  await expect(board.demo).toBeVisible();
});

test('las métricas muestran las cifras de la jornada y siguen al turno', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  await board.unfold('Métricas');
  const fact = (label: string) =>
    page.getByRole('term').filter({ hasText: label }).locator('xpath=following-sibling::dd');
  await expect(fact('Eventos recibidos')).not.toHaveText('161');

  // Hasta las 12:00 la jornada tiene 161 eventos: 152 aceptados, 5 repetidos y 4 rechazados.
  await turn.advance('12:00');
  await expect(fact('Eventos recibidos')).toHaveText('161');
  await expect(fact('Aceptados, repetidos, rechazados')).toHaveText('152, 5, 4');

  const { esperas, escalamientos } = await turn.metrics();
  await expect(fact('Escalamientos')).toHaveText(String(escalamientos));
  const table = page.getByRole('table', { name: /^Espera desde el triage/ });
  for (const row of esperas) {
    const cells = table
      .getByRole('row')
      .filter({ hasText: `C${row.categoria}` })
      .getByRole('cell');
    const minutes = (value: number | null) => (value === null ? 'Sin datos' : `${value} min`);
    await expect(cells).toHaveText([
      String(row.atendidos),
      String(row.atendidos_fuera_de_objetivo),
      minutes(row.espera_mediana_min),
      minutes(row.espera_p90_min),
    ]);
  }
});
