import { type BoardPage, expect, type Turn, test, BoardPage as WorkBoard } from './support.ts';

/**
 * Recorridos completos, solo con clics y teclado. La API arma lo que ya pasó antes de empezar, y cada
 * uno termina en lo que ve quien sigue. Los números son los de docs/estrategia-de-pruebas.md.
 */

async function moveTo(board: BoardPage, patient: string, box: string): Promise<void> {
  await board
    .row(patient)
    .getByRole('button', { name: new RegExp(`^Pasar a (un box…|BOX-\\d+), ${patient}$`) })
    .click();
  await board.choose(new RegExp(`^${box}`));
  await board.dialog.getByRole('button', { name: `Pasar a ${box}` }).click();
  await expect(board.page.getByRole('dialog')).toHaveCount(0);
}

/** Pasa a quienes están antes, hasta que alguien escalada a C2 queda en el lugar 1. */
async function raisedFirst(turn: Turn): Promise<string> {
  for (;;) {
    const [first] = (await turn.board()).cola;
    if (!first) throw new Error('No queda nadie escalada');
    if (first.escalada && first.categoria_efectiva === 2) return first.paciente_id;
    await turn.move(first.paciente_id, 'BOX-8');
  }
}

test('1. pedir box, pasar y registrar el alta: Historial tiene los tres hechos', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  const [first = ''] = await board.patients();
  await board.now.getByRole('button', { name: 'Pedir box' }).click();
  await board.now.getByRole('button', { name: /^Pasar a BOX-\d+$/ }).click({ timeout: 25_000 });
  const confirm = board.dialog.getByRole('button', { name: /^Pasar a BOX-\d+$/ });
  const box = (await confirm.innerText()).replace('Pasar a ', '');
  await confirm.click();
  await expect(board.row(first)).toHaveCount(0);

  await board.goTo('Boxes');
  const card = page.getByRole('region', { name: box, exact: true });
  await card.getByRole('button', { name: `Registrar salida, ${first}` }).click();
  await board.dialog.getByRole('button', { name: 'Alta' }).click();
  await expect(page.locator(`[data-row="${first}"]`)).toHaveCount(0);

  await page.goto('/?vista=historial&seccion=cambios');
  const facts = page.getByRole('listitem').filter({ hasText: first });
  await expect(facts.filter({ hasText: /box asignado|Camas asignó/i })).not.toHaveCount(0);
  await expect(facts.filter({ hasText: /paso|pasó/i })).not.toHaveCount(0);
  await expect(facts.filter({ hasText: /alta/i })).not.toHaveCount(0);
});

test('2. con camas caídas, una C1 sin pedir box pasa a uno elegido entre los ocho', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await turn.receive('PAC-900', 1);
  await turn.setBedSystemDown(true);
  await board.open(turn);
  await expect(board.now).toContainText('PAC-900');
  await board.now.getByRole('button', { name: 'Pasar a un box…' }).click();
  await expect(board.dialog.getByRole('radio')).toHaveCount(8);
  await board.choose(/^BOX-6/);
  await board.dialog.getByRole('button', { name: 'Pasar a BOX-6' }).click();
  await expect(board.row('PAC-900')).toHaveCount(0);
  const { en_atencion } = await turn.board();
  expect(en_atencion.find((row) => row.paciente_id === 'PAC-900')?.box).toBe('BOX-6');
});

test('3. con ocho solicitudes C5 en curso, pedir box para una C1 no se rechaza y se resuelve', async ({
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
  await board.row('PAC-900').getByRole('button', { name: 'Pedir box, PAC-900' }).click();
  await expect(board.row('PAC-900')).toContainText(/Intento|pendiente de box/);
  await expect(board.now.getByRole('alert')).toHaveCount(0);
  await turn.setBedSystemDown(false);
  await expect(board.row('PAC-900')).toContainText(/BOX-\d+, falta pasar/, { timeout: 25_000 });
});

test('4. si en el box reservado ya figura una C1, el aviso la nombra y se elige otro', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  const [patient = ''] = (await turn.board()).cola.map(({ paciente_id }) => paciente_id);
  const box = await turn.assign(patient);
  await turn.receive('PAC-900', 1);
  // Otro sistema escribe el box en minúscula: es el mismo.
  await turn.startCare('PAC-900', box.toLowerCase());
  await board.open(turn);
  await expect(board.now).toContainText(new RegExp(`Su ${box}: figura PAC-900`, 'i'));
  await expect(board.page.locator('body')).not.toContainText(/lib[eé]r/i);

  const other = box === 'BOX-5' ? 'BOX-6' : 'BOX-5';
  await board.now.locator('[data-main]').click();
  await expect(board.dialog.getByRole('status')).toContainText(`En ${box} figura PAC-900`);
  await board.choose(new RegExp(`^${other}`));
  await board.dialog.getByRole('button', { name: `Pasar a ${other}` }).click();
  await expect(board.row(patient)).toHaveCount(0);
  const { en_atencion } = await turn.board();
  expect(en_atencion.find((row) => row.paciente_id === patient)?.box).toBe(other);
});

test('5. pasar por error y volver a la cola conserva lugar, espera y escalamiento', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  const patient = await raisedFirst(turn);
  const before = (await turn.board()).cola[0];
  await board.open(turn);
  await moveTo(board, patient, 'BOX-3');
  await expect(board.row(patient)).toHaveCount(0);

  await page.getByRole('button', { name: 'Corregir', exact: true }).click();
  await board.dialog.getByRole('button', { name: /^No debía pasar/ }).click();
  await board.choose(/^Error de registro/);
  await board.dialog.getByRole('button', { name: 'Anular el paso' }).click();
  await expect(board.row(patient)).toBeVisible();
  await expect(board.page.getByRole('status').filter({ hasText: patient })).toContainText(
    `${patient} volvió a la cola con toda su espera.`,
  );

  await page.reload();
  expect((await board.patients())[0]).toBe(patient);
  const { posicion, espera_min, escalada, categoria_efectiva } = (await turn.board()).cola[0] ?? {};
  expect({ posicion, espera_min, escalada, categoria_efectiva }).toEqual({
    posicion: before?.posicion,
    espera_min: before?.espera_min,
    escalada: true,
    categoria_efectiva: 2,
  });
});

test('6. anulado su paso, si en su box ya figura otra persona se ve antes de volver a pasar', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  const [patient = ''] = (await turn.board()).cola.map(({ paciente_id }) => paciente_id);
  const box = await turn.assign(patient);
  await board.open(turn);
  await moveTo(board, patient, box);
  await turn.receive('PAC-900', 1);
  await turn.move('PAC-900', box);

  await board.goTo('Boxes');
  await board.page
    .locator(`[data-row="${patient}"]`)
    .getByRole('button', { name: `Corregir ${patient}` })
    .click();
  await board.dialog.getByRole('button', { name: /^No debía pasar/ }).click();
  await board.choose(/^No llegó a entrar/);
  await board.dialog.getByRole('button', { name: 'Anular el paso' }).click();
  await expect(board.page.getByRole('dialog')).toHaveCount(0);

  await board.goTo('Cola');
  await expect(board.row(patient)).toContainText(new RegExp(`${box}: figura PAC-900`));
  await board
    .row(patient)
    .getByRole('button', { name: `Pasar a un box…, ${patient}` })
    .click();
  await expect(board.dialog.getByRole('status')).toContainText(`En ${box} figura PAC-900`);
});

test('7. a quien ya salió con alta no se le ofrece anular su paso', async ({ board, newTurn }) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  const [patient = ''] = await board.patients();
  await moveTo(board, patient, 'BOX-2');
  await board.goTo('Boxes');
  const row = board.page.locator(`[data-row="${patient}"]`);
  await expect(row.getByRole('button', { name: `Corregir ${patient}` })).toBeVisible();
  await row.getByRole('button', { name: `Registrar salida, ${patient}` }).click();
  await board.dialog.getByRole('button', { name: 'Alta' }).click();
  await expect(row).toHaveCount(0);

  await board.page.goto('/?vista=historial&seccion=recibido');
  await board.page.getByRole('button', { name: patient, exact: true }).first().click();
  await expect(board.dialog.getByRole('heading', { name: 'Historial' })).toBeVisible();
  await expect(board.dialog.getByRole('button', { name: 'Anular la salida' })).toBeVisible();
  await expect(board.dialog.getByRole('button', { name: /^Corregir|^Anular el paso/ })).toHaveCount(
    0,
  );
});

test('8. dos pantallas pasan a la misma persona: queda un solo paso y la otra lee qué pasó', async ({
  context,
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  await board.open(turn);
  const other = new WorkBoard(await context.newPage());
  await other.open(turn);
  const [patient = ''] = await board.patients();
  for (const screen of [board, other]) {
    await screen
      .row(patient)
      .getByRole('button', { name: `Pasar a un box…, ${patient}` })
      .click();
    await screen.choose(/^BOX-4/);
  }
  await board.dialog.getByRole('button', { name: 'Pasar a BOX-4' }).click();
  await expect(other.dialog.getByRole('alert')).toContainText(`${patient} ya pasó a BOX-4`);
  await expect(other.dialog.getByRole('button', { name: /^Pasar a/ })).toHaveCount(0);
  await other.dialog.getByRole('button', { name: 'Cerrar' }).click();

  // La otra pantalla abre «Corregir» y, antes de que confirme, esta anula y vuelve a pasar.
  await other.goTo('Boxes');
  await other.page.getByRole('button', { name: `Corregir ${patient}` }).click();
  await other.dialog.getByRole('button', { name: /^No debía pasar/ }).click();
  await other.choose(/^Error de registro/);

  await board.page.getByRole('button', { name: 'Corregir', exact: true }).click();
  await board.dialog.getByRole('button', { name: /^No debía pasar/ }).click();
  await board.choose(/^Error de registro/);
  await board.dialog.getByRole('button', { name: 'Anular el paso' }).click();
  await expect(board.row(patient)).toBeVisible();
  await moveTo(board, patient, 'BOX-5');

  await other.dialog.getByRole('button', { name: 'Anular el paso' }).click();
  await expect(other.dialog.getByRole('alert')).toContainText('BOX-5');
  const { en_atencion } = await turn.board();
  const steps = en_atencion.filter((row) => row.paciente_id === patient);
  expect(steps.map(({ box }) => box)).toEqual(['BOX-5']);
});

test('9. en Triage se recibe y se clasifica; el mismo código en minúscula no crea otra persona', async ({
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
  ).toContainText(/pac-901 ya figura/i);
  const people = await turn.board();
  const known = [...people.cola, ...people.esperando_triage].filter(
    ({ paciente_id }) => paciente_id.toUpperCase() === 'PAC-901',
  );
  expect(known).toHaveLength(1);

  await board.goTo('Cola');
  await expect(board.row('PAC-901')).toBeAttached();
});

test('10. con alguien en los ocho boxes, pasar a uno ocupado avisa y deja seguir', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('07:00');
  for (let box = 1; box <= 8; box += 1) {
    await turn.receive(`PAC-96${box}`, 3);
    await turn.move(`PAC-96${box}`, `BOX-${box}`);
  }
  await turn.receive('PAC-900', 1);
  await board.open(turn);
  await board.row('PAC-900').getByRole('button', { name: 'Pasar a un box…, PAC-900' }).click();
  await board.choose(/^BOX-3/);
  await expect(board.dialog.getByRole('status')).toContainText(/En BOX-3 figuran? /);
  await expect(board.dialog).not.toContainText(/\blibres?\b/i);
  await board.dialog.getByRole('button', { name: 'Pasar a BOX-3' }).click();
  await expect(board.row('PAC-900')).toHaveCount(0);
  await board.goTo('Boxes');
  await expect(board.page.getByRole('region', { name: 'BOX-3', exact: true })).toContainText(
    'PAC-900',
  );
  await expect(board.page.locator('body')).not.toContainText(/\blibres?\b/i);
});

test('12. una C2 que esperó más de 20 minutos sigue contada en todas las vistas', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('06:00');
  await turn.receive('PAC-900', 2);
  await turn.advance('06:31');
  await turn.put('/reloj', { accion: 'reproducir', velocidad: 'real' });
  for (const view of ['cola', 'triage', 'boxes', 'historial', 'personal']) {
    await board.open(turn, view);
    await expect(board.strip, view).toContainText('C2');
    await expect(board.strip, view).toContainText(/excedida/);
    await expect(page.locator('body'), view).not.toContainText('Sin avisos urgentes');
  }
});
