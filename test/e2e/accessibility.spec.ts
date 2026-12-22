import { axeViolations, expect, type Turn, test } from './support.ts';

// La animación de entrada del panel cambia por un instante el contraste que mide axe.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Avisos de los tres niveles, solicitudes pendientes y alguien por aclarar. */
async function busyTurn(newTurn: (time?: string) => Promise<Turn>): Promise<Turn> {
  const turn = await newTurn('10:24');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-204');
  await turn.sendTriageWithoutArrival('PAC-902');
  await expect.poll(async () => (await turn.board()).resumen.pendientes_de_box).toBe(1);
  return turn;
}

test('inicio sin faltas de accesibilidad', async ({ page, board }) => {
  await page.goto('/');
  await expect(board.startTitle).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme === 'light' ? 'tema claro' : 'tema oscuro', () => {
    test.use({ colorScheme });

    test('tablero sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      await expect(board.band).toBeVisible();
      await board.unfold('Enviar un evento');
      await board.unfold('Cargar un archivo de eventos');
      await board.unfold('Eventos recibidos');
      await board.unfold('Métricas');
      await expect(page.getByText('Escalamientos', { exact: true })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('panel sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      await board.openPatient('PAC-204');
      expect(await axeViolations(page)).toEqual([]);
    });

    test('sin conexión, sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await board.open(await busyTurn(newTurn));
      await board.goOffline();
      expect(await axeViolations(page)).toEqual([]);
    });

    test('vista de sala sin faltas de accesibilidad', async ({ page, board, newTurn }) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await board.open(await busyTurn(newTurn));
      await board.header.getByRole('button', { name: 'Vista de sala' }).click();
      await expect(board.demo).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
