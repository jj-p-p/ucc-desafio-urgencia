import { expect, tabTo, test } from './support.ts';

test('el recorrido completo se puede hacer solo con el teclado', async ({ page, board }) => {
  // Son decenas de teclas, y cada una se graba en la traza.
  test.slow();
  await page.goto('/');
  const press = (key: string) => page.keyboard.press(key);

  // Abrir la jornada.
  await tabTo(page.getByRole('button', { name: 'Ver la jornada de ejemplo' }));
  await press('Enter');
  await expect(board.title).toBeFocused();

  // Avanzar hasta las 07:00: la hora va después del día, el mes y el año.
  const narrow = await board.isNarrow();
  await tabTo(
    narrow
      ? board.header.getByRole('button', { name: 'Más', exact: true })
      : page.getByRole('button', { name: 'Demostración' }),
  );
  await press('Enter');
  const tools = narrow
    ? page.getByRole('dialog', { name: 'Más' })
    : page.getByRole('region', { name: 'Demostración', exact: true });
  await tabTo(tools.getByLabel('Fecha y hora'), 'Tab');
  for (let part = 0; part < 3; part += 1) await press('ArrowRight');
  await page.keyboard.type('0700');
  await press('Enter');
  await board.expectTime('07:00');
  await press('Escape');
  await expect(tools).toHaveCount(0);

  // El primer elemento de la página salta a la cola.
  const skipLink = page.getByRole('link', { name: 'Ir a la cola' });
  await tabTo(skipLink, 'Shift+Tab');
  await expect(skipLink).toBeInViewport({ ratio: 1 });
  await press('Enter');
  await expect(board.title).toBeFocused();

  // La lista es una sola parada: las flechas recorren sus filas y sus acciones.
  const [first = '', second = ''] = await board.patients();
  await tabTo(board.code(first));
  await press('ArrowDown');
  await expect(board.code(second)).toBeFocused();
  await press('ArrowUp');
  await press('End');
  await expect(board.code((await board.patients()).at(-1) ?? '')).toBeFocused();
  await press('Home');

  // Abrir su panel: el foco queda dentro y vuelve a la fila con Escape.
  await press('Enter');
  await expect(board.dialog.getByRole('heading', { name: 'Historial' })).toBeVisible();
  await expect(board.dialog.locator(':focus')).toHaveCount(1);
  await press('Escape');
  await expect(board.code(first)).toBeFocused();

  // Pedir box y pasarla, con la misma tecla sobre el mismo botón.
  const step = board.row(first).locator('[data-step]');
  await press('ArrowRight');
  await expect(step).toBeFocused();
  await press('Enter');
  await expect(step).toHaveText(/^Pasar a BOX-\d+$/, { timeout: 25_000 });
  await expect(step).toBeFocused();
  await press('Enter');
  await expect(board.row(first)).toHaveCount(0, { timeout: 10_000 });
  await expect(board.code(second)).toBeFocused();

  // Recibir a alguien en Triage.
  await tabTo(board.tab('Triage'), narrow ? 'Tab' : 'Shift+Tab');
  await press('Enter');
  await expect(board.title).toBeFocused();
  await tabTo(page.getByLabel('Paciente'));
  await page.keyboard.type('901');
  await press('Enter');
  await expect(board.code('PAC-901', board.untriaged)).toBeAttached();
});

test('una lista se abre con el estilo del tablero y se elige con el teclado', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  if (await board.isNarrow()) await page.goto('/historial/relevo');
  const list = page.locator('select:visible').first();
  const chosen = await list.inputValue();
  await list.focus();
  await page.keyboard.press('Space');
  const option = list.locator('option').nth(1);
  // La lista del navegador no está en la página: ahí las opciones no miden nada.
  await expect.poll(async () => (await option.boundingBox())?.height ?? 0).toBeGreaterThan(40);
  await expect(option).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toHaveValue((await option.getAttribute('value')) ?? '');
  expect(await list.inputValue()).not.toBe(chosen);
});
