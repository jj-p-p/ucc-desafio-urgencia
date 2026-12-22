import { axeViolations, expect, type Turn, test, type ViewName } from './support.ts';

// La animación de entrada cambia por un instante el contraste que mide axe.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const VIEWS: ViewName[] = ['Cola', 'Triage', 'Boxes', 'Historial'];

/** Avisos de todo tipo, solicitudes pendientes, alguien por aclarar y alguien en un box. */
async function busyTurn(newTurn: (time?: string) => Promise<Turn>): Promise<Turn> {
  const turn = await newTurn('10:24');
  await turn.startCare('PAC-221', 'BOX-3');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-204');
  await turn.sendTriageWithoutArrival('PAC-902');
  await expect.poll(async () => (await turn.board()).resumen.pendientes_de_box).toBe(1);
  return turn;
}

test('inicio sin faltas de accesibilidad', async ({ page, board }) => {
  await page.goto('/');
  await expect(board.startTitle).toBeVisible();
  for (const more of await page.locator('summary').all()) await more.click();
  expect(await axeViolations(page)).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme === 'light' ? 'tema claro' : 'tema oscuro', () => {
    test.use({ colorScheme });

    test('las cuatro vistas sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      for (const view of VIEWS) {
        await board.goTo(view);
        expect(await axeViolations(page), view).toEqual([]);
      }
    });

    test('cada sección de Historial sin faltas de accesibilidad', async ({
      page,
      board,
      newTurn,
    }) => {
      const turn = await busyTurn(newTurn);
      await board.open(turn, 'historial');
      for (const section of ['avisos', 'recibido', 'cambios', 'metricas', 'corte']) {
        await page.goto(`/?vista=historial&seccion=${section}`);
        await expect(page.getByText('Cargando')).toHaveCount(0);
        await expect(board.title).toBeAttached();
        expect(await axeViolations(page), section).toEqual([]);
      }
    });

    test('los cuadros sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      await board.openPatient('PAC-204');
      expect(await axeViolations(page), 'panel').toEqual([]);
      await board.dialog.getByRole('button', { name: 'Pasar a un box…' }).click();
      await board.choose(/^BOX-3/);
      expect(await axeViolations(page), 'pasar').toEqual([]);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      const tools = await board.tools();
      await expect(tools.getByRole('heading', { name: 'Enviar un evento' })).toBeVisible();
      expect(await axeViolations(page), 'demostración').toEqual([]);
    });

    test('sin conexión, sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      await board.goOffline();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('las dos pantallas de pared sin faltas de accesibilidad', async ({
      page,
      board,
      newTurn,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      const turn = await busyTurn(newTurn);
      await board.open(turn, 'personal');
      await expect(page.getByRole('region', { name: 'Sigue' })).toBeVisible();
      expect(await axeViolations(page), 'personal').toEqual([]);
      const { turno } = await turn.board();
      await page.goto(`/?vista=espera#pantalla=${turno.codigo_llamados}`);
      await expect(page.getByText('Se atiende por gravedad, no por llegada.')).toBeVisible();
      expect(await axeViolations(page), 'espera').toEqual([]);
    });
  });
}
