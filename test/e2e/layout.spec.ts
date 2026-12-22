import {
  type BoardPage,
  coveredFocus,
  doubleText,
  expect,
  sidewaysOverflow,
  type Turn,
  test,
} from './support.ts';

const NARROW = { width: 360, height: 780 };

/** Con todo lo que puede ocupar lugar: banda, pendientes, por aclarar y escalados. */
async function crowd(turn: Turn): Promise<void> {
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-204');
  await turn.requestBox('PAC-221');
  await turn.sendTriageWithoutArrival('PAC-902');
  await expect.poll(async () => (await turn.board()).resumen.pendientes_de_box).toBe(2);
}

async function unfoldAll(board: BoardPage): Promise<void> {
  for (const title of [
    'Enviar un evento',
    'Cargar un archivo de eventos',
    'Este turno',
    'Eventos recibidos',
  ]) {
    await board.unfold(title);
  }
}

for (const { name, double } of [
  { name: 'a 360 px', double: false },
  { name: 'a 360 px con el texto al 200 %', double: true },
]) {
  test.describe(name, () => {
    test.use({ viewport: NARROW });

    test.beforeEach(async ({ page }) => {
      if (double) await doubleText(page);
    });

    test('el inicio no obliga a desplazarse hacia el lado', async ({ page, board }) => {
      await page.goto('/');
      await expect(board.startTitle).toBeVisible();
      await page.getByText('Repetir las mismas fallas del sistema de camas').click();
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);
    });

    test('el tablero completo no obliga a desplazarse hacia el lado', async ({
      page,
      board,
      newTurn,
    }) => {
      const turn = await newTurn('11:05');
      await crowd(turn);
      await board.open(turn);
      await expect(board.row('PAC-204')).toContainText('Pendiente de box');
      // Con la letra normal, ni la banda con dos avisos saca de la primera vista a quien sigue.
      if (!double) await expect(board.next).toBeInViewport({ ratio: 1 });
      await unfoldAll(board);
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);

      await board.openPatient('PAC-204');
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);
      await board.goOffline();
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);
    });

    test('las métricas no obligan a desplazarse hacia el lado', async ({
      page,
      board,
      newTurn,
    }) => {
      await board.open(await newTurn('11:05'));
      await board.unfold('Métricas');
      await expect(page.getByText('Escalamientos', { exact: true })).toBeVisible();
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);
    });
  });
}

test.describe('a 768 px, con la banda fija arriba', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('al retroceder con Mayús+Tab, la banda nunca tapa lo que tiene el foco', async ({
    page,
    board,
    newTurn,
  }) => {
    // Cada tecla se mide y se graba en la traza: con el equipo ocupado tarda.
    test.slow();
    const turn = await newTurn('11:05');
    await crowd(turn);
    await board.open(turn);
    await board.rows.nth(14).getByRole('button').last().focus();
    await expect(board.band).toBeInViewport();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);

    const skipLink = page.getByRole('link', { name: 'Ir a la cola' });
    const covered: string[] = [];
    for (let press = 0; press < 100; press += 1) {
      await page.keyboard.press('Shift+Tab');
      const hidden = await coveredFocus(page);
      if (hidden) covered.push(hidden);
      if (await skipLink.evaluate((link) => link === document.activeElement)) break;
    }
    await expect(skipLink).toBeFocused();
    expect(covered).toEqual([]);
  });
});

test('pedir box no cambia el alto de las filas ni corre los botones', async ({
  page,
  board,
  newTurn,
}, { project }) => {
  test.skip(project.name === 'movil', 'En teléfono cada fila es una tarjeta que crece.');
  const turn = await newTurn('11:05');
  await board.open(turn);
  const heights = () =>
    page
      .locator('.queue tbody tr')
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const before = await heights();

  await turn.setBedSystemDown(true);
  for (const patient of ['PAC-204', 'PAC-221', 'PAC-223']) await turn.requestBox(patient);
  await expect(board.row('PAC-223')).toContainText('Reintentar');
  expect(await heights()).toEqual(before);
});
