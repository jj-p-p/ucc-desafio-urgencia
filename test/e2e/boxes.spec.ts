import { expect, test } from './support.ts';

/** Las demoras del sistema de camas son al azar: una solicitud puede tomar varias rondas. */
const BOX_TIMEOUT = 25_000;
const ASSIGNED = /BOX-\d+ asignado/;

test('pide box para quien sigue y lo muestra asignado, sin sacarla de la cola', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const [first = '', second = ''] = await board.patients();
  await board.next.getByRole('button', { name: `Pedir box para ${first}` }).click();

  await expect(board.next.getByText(ASSIGNED)).toBeVisible({ timeout: BOX_TIMEOUT });
  await expect(board.row(first).getByText(ASSIGNED)).toBeVisible();
  await expect(board.row(first).getByRole('button', { name: /box/ })).toHaveCount(0);
  await expect(board.next).toContainText(`Sigue ${first}`);
  await expect(board.next).toContainText(`Falta pedir box para ${second}`);
});

test('con el sistema de camas caído queda pendiente a la vista, y al volver obtiene su box', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const patients = await board.patients();
  const patient = patients[2] ?? '';
  const outage = board.demo.getByRole('switch', { name: 'Simular una caída' });
  await outage.click();
  await expect(outage).toBeChecked();

  await board
    .row(patient)
    .getByRole('button', { name: `Pedir box para ${patient}` })
    .click();
  await expect(board.row(patient)).toContainText('Pendiente de box');
  await expect(board.band).toContainText('Pendiente de box');
  await expect(board.band.getByRole('button', { name: patient })).toBeVisible();
  await expect(board.demo).toContainText(/fallas? seguidas?/);
  expect(await board.patients()).toEqual(patients);

  await outage.click();
  await expect(outage).not.toBeChecked();
  await expect(board.row(patient).getByText(ASSIGNED)).toBeVisible({ timeout: BOX_TIMEOUT });
  await expect(board.band).toHaveCount(0);
  await expect(board.demo).toContainText('Disponible');
  expect(await board.patients()).toEqual(patients);
});

test('si un reintento de fondo quita el botón con foco, este pasa al estado del box', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-221');
  await board.open(turn);
  const row = board.row('PAC-221');
  await row.getByRole('button', { name: 'Reintentar para PAC-221' }).focus();
  await turn.setBedSystemDown(false);

  await expect(row.getByText(ASSIGNED)).toBeVisible({ timeout: BOX_TIMEOUT });
  await expect(row.locator(':focus')).toHaveText(ASSIGNED);
});

test('un box reservado que no se usó se avisa y se cierra a mano', async ({ board, newTurn }) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  const [first = ''] = await board.patients();
  await turn.requestBox(first);
  await expect(board.row(first).getByText(ASSIGNED)).toBeVisible({ timeout: BOX_TIMEOUT });
  await turn.startCare(first, 'BOX-OTRO');
  await expect(board.row(first)).toHaveCount(0);

  const alerts = board.page.getByRole('region', { name: /^Alertas vigentes/ });
  const alert = alerts.getByRole('listitem').filter({ hasText: 'Box sin uso' });
  await alert.getByRole('button', { name: first }).click();
  await board.panel.getByRole('button', { name: /^Ya liberé BOX-/ }).click();
  await expect(board.panel).toContainText(/Cerrada, con BOX-/);
  await expect(board.panel.getByRole('heading', { name: first })).toBeFocused();
  await expect(alert).toHaveCount(0);
});
