import type { Board } from '../../src/contract.ts';
import { expect, sidewaysOverflow, test } from './support.ts';

/** «Quién se pasó de su tiempo»: por categoría, en el filtro, en cada fila y en la pared. */

const late = ({ cola }: Board) => cola.filter((row) => row.excedido_min > 0);

test('cada categoría dice cuántas excedidas hay y cuál es la más excedida', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const shown = await turn.board();
  const { por_triage } = shown.resumen;
  const narrow = await board.isNarrow();
  const items = narrow
    ? board.page.getByRole('region', { name: 'Lista de la cola' }).getByRole('listitem')
    : board.times.getByRole('listitem');
  await expect(items).toHaveCount(5);
  for (const [index, { excedidos, esperando, mas_excedida }] of por_triage.entries()) {
    await expect(items.nth(index)).toContainText(`${excedidos} de ${esperando}`);
    if (!narrow && mas_excedida) await expect(items.nth(index)).toContainText(mas_excedida);
  }
  if (!narrow) {
    await expect(
      board.times.getByRole('button', {
        name: `${late(shown).length} de ${shown.cola.length} excedidas`,
      }),
    ).toBeInViewport();
  }
});

test.describe('en escritorio', () => {
  test.skip(({ isMobile }) => isMobile, 'En teléfono se filtra por categoría');

  test('el número de excedidas abre exactamente a esas personas, en el orden de la cola', async ({
    page,
    board,
    newTurn,
  }) => {
    const turn = await newTurn('11:05');
    await board.open(turn);
    const expected = late(await turn.board()).map((row) => row.paciente_id);
    await board.times.getByRole('button', { name: /excedidas$/ }).click();
    expect(await board.patients()).toEqual(expected);
    await expect(page.getByText(`Mostrando ${expected.length} de `)).toBeVisible();
    await page.getByRole('button', { name: 'Quitar filtro' }).click();
    await expect(board.rows).toHaveCount((await turn.board()).cola.length);
  });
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

test('sin excedidas no lo da por bueno sin la hora, y aparecen solas cuando se cumple el plazo', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:20');
  await board.open(turn);
  expect(late(await turn.board())).toEqual([]);
  const place = (await board.isNarrow())
    ? board.page.getByRole('region', { name: 'Lista de la cola' })
    : board.times;
  if (!(await board.isNarrow())) await expect(place).toContainText('Datos de las 06:20.');
  await turn.advance('08:00');
  await expect(place).not.toContainText('Nadie excedida');
  await expect(place).toContainText(/[1-9]\d* de \d+/);
});

test('el pie cuenta a quienes no se ven, y lleva a la primera C1 o C2', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('17:14');
  await board.open(turn);
  const { cola } = await turn.board();
  const seen = async () => {
    const list = await page.getByRole('region', { name: 'Lista de la cola' }).boundingBox();
    if (!list) throw new Error('La lista no está a la vista');
    // Lo que tapa el título de su grupo, pegado arriba, tampoco se ve.
    const boxes = await board.rows.evaluateAll((rows) =>
      rows.map((row) => {
        const { left, top, bottom } = row.getBoundingClientRect();
        const isUncovered = row.contains(document.elementFromPoint(left + 4, top + 2));
        return { code: row.getAttribute('data-row'), top, bottom, isUncovered };
      }),
    );
    return boxes.filter(
      ({ top, bottom, isUncovered }) =>
        isUncovered && top >= list.y - 1 && bottom <= list.y + list.height + 1,
    );
  };
  const foot = page.locator('.count-hidden');
  const numbers = async () => (await foot.innerText()).match(/\d+(?=\.)/g)?.map(Number) ?? [];
  const [hidden = 0, urgent = 0] = await numbers();
  const visible = await seen();
  expect(hidden).toBe(cola.length - visible.length);
  const codes = new Set(visible.map(({ code }) => code));
  const hiddenUrgent = cola.filter(
    (row) => row.categoria_triage <= 2 && !codes.has(row.paciente_id),
  );
  expect(urgent).toBe(hiddenUrgent.length);

  if (urgent > 0) {
    await page.getByRole('button', { name: 'Ir a la primera' }).click();
    await expect(board.code(hiddenUrgent[0]?.paciente_id ?? '')).toBeFocused();
    const codesNow = new Set((await seen()).map(({ code }) => code));
    expect((await numbers())[0]).toBe(cola.length - codesNow.size);
    expect(codesNow).toContain(hiddenUrgent[0]?.paciente_id);
  }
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
