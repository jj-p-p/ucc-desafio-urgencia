import { expect, tabTo, test } from './support.ts';

test('el recorrido completo se puede hacer solo con el teclado', async ({ page, board }) => {
  // Son decenas de teclas, y cada una se graba en la traza.
  test.slow();
  await page.goto('/');
  const press = (key: string) => page.keyboard.press(key);

  // Abrir la jornada.
  await tabTo(page.getByRole('button', { name: 'Abrir la jornada' }));
  await press('Enter');
  await expect(board.queueTitle).toBeFocused();

  // Avanzar hasta las 07:00: la hora va después del día, el mes y el año.
  await tabTo(board.demo.getByLabel('Avanzar hasta'));
  for (let part = 0; part < 3; part += 1) await press('ArrowRight');
  await page.keyboard.type('0700');
  await press('Enter');
  await board.expectTime('07:00');

  // El primer elemento de la página salta a la cola.
  const skipLink = page.getByRole('link', { name: 'Ir a la cola' });
  await tabTo(skipLink, 'Shift+Tab');
  await expect(skipLink).toBeInViewport({ ratio: 1 });
  await press('Enter');
  await expect(board.queueTitle).toBeFocused();
  await expect(board.queueTitle).toBeInViewport();

  // Pedir box: el foco pasa del botón al estado de la solicitud, en la misma fila.
  const [first = ''] = await board.patients();
  const row = board.row(first);
  await press('Tab');
  await expect(row.getByRole('button', { name: first, exact: true })).toBeFocused();
  await press('Tab');
  await expect(row.getByRole('button', { name: `Pedir box para ${first}` })).toBeFocused();
  await press('Space');
  await expect(row.getByText(/BOX-\d+ asignado/)).toBeVisible({ timeout: 25_000 });
  await expect(row.locator(':focus')).toHaveText(/BOX-\d+ asignado/);

  // Abrir su panel: el foco queda dentro y vuelve a la fila con Escape.
  await press('Shift+Tab');
  await press('Enter');
  await expect(board.panel.getByRole('heading', { name: 'Historial' })).toBeVisible();
  await expect(board.panel.locator(':focus')).toHaveCount(1);
  await press('Escape');
  await expect(row.getByRole('button', { name: first, exact: true })).toBeFocused();

  // Enviar un evento y encontrar a la persona en la cola.
  const form = board.demo;
  await tabTo(form.getByText('Enviar un evento', { exact: true }));
  await press('Enter');
  await tabTo(form.getByLabel('Paciente'));
  await page.keyboard.type('PAC-901');
  await press('Enter');
  await expect(form.getByText(/^EV-\S+: aceptado\.$/)).toBeVisible();
  await expect(board.untriaged.getByRole('button', { name: 'PAC-901' })).toBeAttached();

  // Reproducir y pausar.
  await tabTo(form.getByRole('button', { name: 'Reproducir' }), 'Shift+Tab');
  await press('Enter');
  await expect(form.getByRole('button', { name: 'Pausar' })).toBeFocused();
  await press('Enter');
  await expect(board.header).toContainText('Reloj en pausa');

  // Cambiar a la vista de sala y volver.
  const room = board.header.getByRole('button', { name: 'Vista de sala' });
  await tabTo(room, 'Shift+Tab');
  await press('Enter');
  await expect(board.demo).toHaveCount(0);
  await press('Enter');
  await expect(board.demo).toBeVisible();
});
