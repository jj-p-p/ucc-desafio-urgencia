import { BoardPage, expect, test } from './support.ts';

/** Recorridos completos, solo con clics. La API arma lo que ya pasó antes de empezar. */

test('pedir box, pasar y dar el alta: tres clics, y el Historial tiene los tres hechos', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const [first = ''] = await board.patients();
  const step = board.row(first).locator('[data-step]');
  await step.click();
  await expect(step).toHaveText(/^Pasar a BOX-\d+$/, { timeout: 25_000 });
  await step.click();
  await board.goTo('En atención');
  await page.getByRole('button', { name: `Alta, ${first}` }).click();
  await expect(page.getByRole('button', { name: `Alta, ${first}` })).toHaveCount(0);

  await page.goto('/historial/cambios');
  const facts = page.getByRole('listitem').filter({ hasText: first });
  await expect(facts.filter({ hasText: /box asignado|Camas asignó/i })).not.toHaveCount(0);
  await expect(facts.filter({ hasText: /paso|pasó/i })).not.toHaveCount(0);
  await expect(facts.filter({ hasText: /alta/i })).not.toHaveCount(0);
});

test('con camas caídas, una C1 pasa a un box elegido entre los ocho', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await turn.receive('PAC-900', 1);
  await turn.setBedSystemDown(true);
  await board.open(turn);
  await board
    .row('PAC-900')
    .getByRole('button', { name: /^(Pedir|Elegir) box/ })
    .click();
  await board.row('PAC-900').getByRole('button', { name: 'Elegir box, PAC-900' }).click();
  await expect(board.dialog.getByRole('radio')).toHaveCount(8);
  await board.choose(/^BOX-6/);
  await board.dialog.getByRole('button', { name: 'Pasar a BOX-6' }).click();
  await expect(board.row('PAC-900')).toContainText('Pasó a BOX-6');
  const { en_atencion } = await turn.board();
  expect(en_atencion.find((row) => row.paciente_id === 'PAC-900')?.box).toBe('BOX-6');
});

test('con ocho solicitudes C5 en curso, pedir box para una C1 no se rechaza y se resuelve', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:00');
  const codes = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => `PAC-95${number}`);
  for (const code of codes) await turn.receive(code, 5);
  await turn.setBedSystemDown(true);
  await Promise.all(codes.map((code) => turn.requestBox(code)));
  await turn.receive('PAC-900', 1);
  await board.open(turn);
  const step = board.row('PAC-900').locator('[data-step]');
  await step.click();
  await expect(board.row('PAC-900')).toContainText(/Buscando box|pendiente de box/);
  await turn.setBedSystemDown(false);
  await expect(step).toHaveText(/^Pasar a BOX-\d+$/, { timeout: 25_000 });
});

test('pasar por error y deshacer devuelve a la persona a su lugar, con su espera', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  const [first] = (await turn.board()).cola;
  const patient = first?.paciente_id ?? '';
  await turn.assign(patient);
  await board.open(turn);
  await board.row(patient).locator('[data-step]').click();
  await board
    .row(patient)
    .getByRole('button', { name: `Deshacer, ${patient}` })
    .click();
  await expect(board.row(patient).locator('[data-step]')).toHaveText(/BOX/);

  await page.reload();
  expect((await board.patients())[0]).toBe(patient);
  const [after] = (await turn.board()).cola;
  expect([after?.posicion, after?.espera_min]).toEqual([first?.posicion, first?.espera_min]);
});

test('dos pantallas pasan a la misma persona: queda un solo paso', async ({
  context,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  const patient = (await turn.board()).cola[0]?.paciente_id ?? '';
  const box = await turn.assign(patient);
  await board.open(turn);
  const other = new BoardPage(await context.newPage());
  await other.open(turn);
  const steps = [board, other].map((screen) =>
    screen.row(patient).getByRole('button', { name: `Pasar a ${box}, ${patient}` }),
  );
  for (const step of steps) await expect(step).toBeEnabled();
  await Promise.all(steps.map((step) => step.click()));
  for (const screen of [board, other]) {
    await expect(screen.row(patient)).toHaveCount(0, { timeout: 10_000 });
  }
  const { en_atencion } = await turn.board();
  expect(en_atencion.filter((row) => row.paciente_id === patient)).toHaveLength(1);
});

test('en Triage se recibe y se clasifica; el mismo código en minúscula no crea otra persona', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn, 'triage');
  const field = page.getByLabel('Paciente');
  await field.fill('901');
  await page.getByRole('button', { name: 'Registrar llegada' }).click();
  await board.untriaged.getByRole('button', { name: 'Registrar triage, PAC-901' }).click();
  await board.choose(/C2$/);
  await board.dialog.getByRole('button', { name: 'Confirmar C2' }).click();
  await expect(board.untriaged.locator('[data-row="PAC-901"]')).toHaveCount(0);

  // En teléfono, pegado entero en el mismo campo.
  if (!(await board.isNarrow())) await page.getByRole('button', { name: 'Otro código' }).click();
  await field.fill('pac-901');
  await page.getByRole('button', { name: 'Registrar llegada' }).click();
  await expect(
    page.getByRole('form', { name: 'Registrar llegada' }).or(page.locator('.arrive.ask')),
  ).toContainText(/pac-901 ya /i);
  const people = await turn.board();
  const known = [...people.cola, ...people.esperando_triage].filter(
    ({ paciente_id }) => paciente_id.toUpperCase() === 'PAC-901',
  );
  expect(known).toHaveLength(1);

  await board.goTo('Cola');
  await expect(board.row('PAC-901')).toBeAttached();
});

test('una C2 atrasada se avisa en el encabezado de todas las vistas', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:00');
  await turn.receive('PAC-900', 2);
  await board.open(turn);
  await turn.advance('06:31');
  for (const view of ['Triage', 'En atención', 'Historial', 'Cola'] as const) {
    await board.goTo(view);
    await expect(board.urgent, view).toContainText(/C2/);
  }
});
