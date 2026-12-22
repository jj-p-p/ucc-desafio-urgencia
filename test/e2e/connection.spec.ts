import { expect, isUncovered, test } from './support.ts';

/** Entero, salvo el redondeo de medio píxel que hace Chromium en Linux. */
const FULLY = 0.99;

test('sin conexión lo dice arriba, aunque la cola esté desplazada, y no la mueve', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  const row = board.rows.nth(15);
  // La letra definitiva puede cambiar el alto de lo que está sobre la fila.
  await row.evaluate(() => document.fonts.ready.then(() => {}));
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const before = await row.boundingBox();

  await board.goOffline();
  await expect(board.urgent).toBeInViewport({ ratio: FULLY });
  await expect(board.urgent).toContainText('Sin conexión');
  await expect(board.header).toContainText('Sin datos');
  expect(await row.boundingBox()).toEqual(before);

  await board.goOnline();
  await expect(board.header).toContainText('En pausa');
  expect(await row.boundingBox()).toEqual(before);
});

test('sin conexión no se puede enviar nada, y en «Más» se puede reintentar', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('11:05'));
  await board.goOffline();
  for (const button of await board.rows.first().getByRole('button').all()) {
    if ((await button.getAttribute('data-code')) !== null) continue;
    await expect(button).toHaveAttribute('aria-disabled', 'true');
  }
  const more = await board.openMore();
  await more.getByRole('button', { name: 'Reintentar la conexión' }).click();
  await expect(board.header).toHaveAttribute('data-health', 'stale');
  await board.goOnline();
  await expect(more.getByRole('button', { name: 'Reintentar la conexión' })).toHaveCount(0);
});

test('sin conexión el aviso también se ve dentro del panel', async ({ board, newTurn }) => {
  await board.open(await newTurn('11:05'));
  await board.openPatient('PAC-104');
  await board.goOffline();

  const notice = board.dialog.getByText('Sin conexión. Los datos pueden haber cambiado.');
  await expect(notice).toBeInViewport({ ratio: FULLY });
  expect(await isUncovered(notice)).toBe(true);
  await expect(board.dialog.getByRole('button', { name: 'Reintentar la conexión' })).toBeEnabled();
  await expect(board.dialog).toContainText('4 h 5 min');

  await board.goOnline();
  await expect(notice).toHaveCount(0);
  await expect(board.dialog.getByRole('heading', { name: 'Historial' })).toBeVisible();
});

test('un panel abierto sin conexión se completa solo cuando vuelve', async ({ board, newTurn }) => {
  await board.open(await newTurn('11:05'));
  await board.goOffline();
  await board.code('PAC-104').click();
  await expect(board.dialog).toContainText('Sin conexión.');
  await expect(board.dialog.getByRole('heading', { name: 'Historial' })).toHaveCount(0);

  await board.goOnline();
  await expect(board.dialog.getByRole('heading', { name: 'Historial' })).toBeVisible();
  await expect(board.dialog.getByRole('alert')).toHaveCount(0);
});

test('al volver la red muestra lo que cambió y pregunta qué pasó mientras tanto', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:20');
  await turn.put('/reloj', { accion: 'reproducir', velocidad: 'real' });
  await board.open(turn);
  await board.goOffline();
  await turn.advance('06:26');
  await board.expectTime('06:20');

  await board.goOnline();
  await board.expectTime('06:26');
  const question = board.page.getByText(/¿Pasó algo (mientras no había|sin) conexión\?/);
  await expect(question).toBeVisible();
  await board.page.getByRole('button', { name: 'Descartar aviso' }).click();
  await expect(question).toHaveCount(0);
});

test('lo que cambia otra pantalla se ve enseguida, aunque el puntero esté sobre la lista', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  const [first = '', second = ''] = await board.patients();
  await board.code(second).hover();
  await turn.startCare(first);
  await expect(board.row(first)).toHaveCount(0);
  await expect(board.row(second)).toContainText('Sigue');
});
