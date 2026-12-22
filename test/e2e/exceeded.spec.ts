import type { Board } from '../../src/contract.ts';
import { expect, sidewaysOverflow, test } from './support.ts';

/** «Quién se pasó de su tiempo»: por categoría, en el filtro, en cada fila y en la pared. */

const late = ({ cola }: Board) => cola.filter((row) => row.excedido_min > 0);

const LATE = 'Atrasadas';

test('cada categoría dice cuántas atrasadas hay, y al tocarla quedan solo esas personas', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const { resumen, cola } = await turn.board();
  const chips = page.getByRole('list', { name: LATE }).getByRole('button');
  await expect(chips).toHaveCount(5);
  for (const [index, { excedidos, esperando }] of resumen.por_triage.entries()) {
    await expect(chips.nth(index)).toContainText(`${excedidos} de ${esperando}`);
  }
  await chips.nth(3).click();
  const c4 = cola.filter((row) => row.categoria_triage === 4).map((row) => row.paciente_id);
  expect(await board.patients()).toEqual(c4);
  await page.getByRole('button', { name: 'Quitar filtro' }).click();
  await expect(board.rows).toHaveCount(cola.length);
});

test('un código abre su panel, y al cerrarlo el foco vuelve a la fila', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  const code = board.code('PAC-104');
  await code.click();
  await expect(board.dialog).toHaveAccessibleName('PAC-104');
  await expect(board.dialog).toContainText('4 h 5 min');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(code).toBeFocused();
});

test('las atrasadas aparecen solas cuando se cumple el plazo', async ({ page, board, newTurn }) => {
  const turn = await newTurn('06:20');
  await board.open(turn);
  expect(late(await turn.board())).toEqual([]);
  const chips = page.getByRole('list', { name: LATE });
  await expect(chips.locator('.bad')).toHaveCount(0);
  await turn.advance('08:00');
  await expect(chips.locator('.bad')).not.toHaveCount(0);
  for (const row of late(await turn.board())) {
    await expect(board.row(row.paciente_id).locator('.over')).toHaveText(/^\+\d/);
  }
});

test('quien abre el tablero después ve lo mismo en el encabezado: C2 atrasadas y pendientes', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('12:00');
  await board.open(turn);
  await expect(board.urgent).toContainText('C2 atrasadas: 3');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-225');
  await expect.poll(async () => (await turn.board()).resumen.pendientes_de_box).toBe(1);
  await board.goTo('Triage');
  // Se lee lo que acaba de pasar y se cuenta el resto.
  await expect(board.urgent).toContainText('PAC-225 pendiente de box+1');
});

test('el pie cuenta las C1 y C2 que no se ven, y lleva a la primera', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('17:14');
  await turn.receive('PAC-900', 2);
  await board.open(turn);
  const list = page.getByRole('region', { name: 'Lista de la cola' });
  await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  const { cola } = await turn.board();
  const urgent = cola.filter((row) => row.categoria_triage <= 2);
  const foot = page.locator('.count-hidden');
  await expect(foot).toContainText(`C1 y C2 fuera de la vista: ${urgent.length}`);
  await foot.getByRole('button', { name: 'Ir a la primera' }).click();
  await expect(board.code(urgent[0]?.paciente_id ?? '')).toBeFocused();
  await expect(board.row(urgent[0]?.paciente_id ?? '')).toBeInViewport({ ratio: 0.99 });
});

test.describe('en la pantalla del personal', () => {
  test('solo se mira: no hay ni un control, y lo que no cabe se dice con número', async ({
    page,
    board,
    newTurn,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const turn = await newTurn('11:05');
    await turn.setBedSystemDown(true);
    await turn.requestBox('PAC-204');
    await board.open(turn, 'personal');
    const { cola } = await turn.board();
    await expect(page.getByRole('region', { name: 'Sigue' })).toContainText(
      cola[0]?.paciente_id ?? '',
    );
    await expect(page.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('link')).toHaveCount(0);
    await expect(
      page.getByText(`Tiempo excedido: ${late({ cola } as Board).length} de `),
    ).toBeVisible();
    await expect(page.getByText(`${cola.length - 4} más en la cola`)).toBeVisible();
  });

  for (const width of [360, 768, 1280]) {
    test(`a ${width} px no obliga a desplazarse hacia el lado`, async ({
      page,
      board,
      newTurn,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const turn = await newTurn('11:05');
      await turn.setBedSystemDown(true);
      await turn.requestBox('PAC-207');
      await board.open(turn, 'personal');
      await expect(page.getByRole('region', { name: 'Sigue' })).toBeVisible();
      expect(await sidewaysOverflow(page, width)).toEqual([]);
    });
  }
});
