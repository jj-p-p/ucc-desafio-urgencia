import { expect, isUncovered, test } from './support.ts';

/** Entero, salvo el redondeo de medio píxel que hace Chromium en Linux. */
const FULLY = 0.99;

test('sin conexión avisa pegado abajo, aunque la cola esté desplazada, y no la mueve', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  const row = board.rows.nth(15);
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const before = await row.boundingBox();

  await board.goOffline();
  const notice = board.connectionNotice();
  await expect(notice).toBeInViewport({ ratio: FULLY });
  expect(await isUncovered(notice)).toBe(true);
  await expect(notice).toContainText('Datos de hace menos de 1 min. Reconectando.');
  await expect(board.header.getByRole('status')).toHaveText('Sin conexión');
  expect(await row.boundingBox()).toEqual(before);

  await board.goOnline();
  await expect(board.header.getByRole('status')).toHaveText('En línea');
  expect(await row.boundingBox()).toEqual(before);
});

test('sin conexión el aviso también se ve dentro del panel', async ({ board, newTurn }) => {
  await board.open(await newTurn('11:05'));
  await board.openPatient('PAC-104');
  await board.goOffline();

  const notice = board.connectionNotice(board.panel);
  await expect(notice).toBeInViewport({ ratio: FULLY });
  expect(await isUncovered(notice)).toBe(true);
  await expect(notice.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
  await expect(board.panel).toContainText('245 min');

  await board.goOnline();
  await expect(board.panel.getByRole('heading', { name: 'Historial' })).toBeVisible();
});

test('un panel abierto sin conexión se completa solo cuando vuelve', async ({ board, newTurn }) => {
  await board.open(await newTurn('11:05'));
  await board.goOffline();
  await board.row('PAC-104').getByRole('button', { name: 'PAC-104', exact: true }).click();
  await expect(board.panel.getByRole('alert')).toContainText('No hay conexión con el servicio.');

  await board.goOnline();
  await expect(board.panel.getByRole('heading', { name: 'Historial' })).toBeVisible();
  await expect(board.panel.getByRole('alert')).toHaveCount(0);
});

test('al volver la red muestra lo que cambió durante el corte', async ({ board, newTurn }) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  await board.goOffline();
  await turn.advance('11:05');
  await board.expectTime('09:50');

  await board.goOnline();
  await board.expectTime('11:05');
  await expect(board.row('PAC-103')).toBeVisible();
});

test.describe('con ratón', () => {
  test.skip(({ isMobile }) => isMobile, 'Sin ratón no hay puntero sobre la cola');

  test('la fila bajo el puntero no cambia al cortarse y volver la red', async ({
    page,
    board,
    newTurn,
  }) => {
    const turn = await newTurn('09:50');
    await board.open(turn);
    const [first = '', , third = ''] = await board.patients();
    const button = board.row(third).getByRole('button', { name: `Pedir box para ${third}` });
    const target = await button.boundingBox();
    if (!target) throw new Error('El botón no está a la vista');
    const point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    let step = 0;
    const movePointer = () => page.mouse.move(point.x + (step++ % 2), point.y);
    const underPointer = () =>
      page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('tr')?.textContent ?? '',
        point,
      );

    await movePointer();
    await page.context().setOffline(true);
    await expect(board.connectionNotice()).toBeVisible();
    expect(await underPointer()).toContain(third);

    // Durante el corte alguien sale de la cola: todas las filas subirán un lugar.
    await turn.startCare(first);
    await movePointer();
    await page.context().setOffline(false);
    await expect(async () => {
      await movePointer();
      await expect(board.header.getByRole('status')).toHaveText('En línea', { timeout: 1 });
    }).toPass({ intervals: [50], timeout: 4_000 });
    expect(await underPointer()).toContain(third);

    // Con el puntero quieto, la cola se pone al día.
    await expect(board.row(first)).toHaveCount(0);
    expect(await underPointer()).not.toContain(third);
  });
});
