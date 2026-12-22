import { DAY, expect, type Locator, test } from './support.ts';

interface Draft {
  type: string;
  patient: string;
  id: string;
  category?: string;
}

async function sendEvent(tools: Locator, { type, patient, id, category }: Draft) {
  await tools.getByLabel('Tipo').selectOption(type);
  await tools.getByLabel('Paciente').fill(patient);
  if (category) await tools.getByLabel('Categoría').selectOption(category);
  await tools.getByLabel('Código del evento').fill(id);
  await tools.getByRole('button', { name: 'Enviar evento' }).click();
}

test('un evento aceptado, repetido o rechazado dice su resultado y queda en Historial', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const tools = await board.tools();
  const result = tools.getByRole('status').filter({ hasText: /PAC-901/ });

  const arrival = { type: 'Llegada', patient: 'PAC-901', id: 'EV-M1' };
  await sendEvent(tools, arrival);
  await expect(result).toHaveText(/^Se registró la llegada de PAC-901, a las 07:00\./);

  await sendEvent(tools, arrival);
  await expect(result).toHaveText('Ya estaba registrado: la llegada de PAC-901. No se repitió.');

  await sendEvent(tools, { type: 'Alta', patient: 'PAC-901', id: 'EV-M2' });
  await expect(result).toHaveText(/PAC-901/);
  await expect(result).not.toHaveText(/^Se registró|^Ya estaba/);

  await sendEvent(tools, { type: 'Triage', patient: 'PAC-901', id: 'EV-M3', category: 'C1' });
  await expect(result).toHaveText(/^Se registró el triage C1 de PAC-901/);
  await page.keyboard.press('Escape');
  await expect(board.row('PAC-901')).toContainText('Sigue');

  await page.goto('/historial/recibido');
  const entries = page.getByRole('listitem').filter({ hasText: 'PAC-901' });
  await expect(entries).toHaveCount(4);
  await expect(entries.nth(0)).toContainText(/Triage C1.*Aceptado.*EV-M3/s);
  await expect(entries.nth(1)).toContainText(/Alta.*Rechazado.*EV-M2/s);
  await expect(entries.nth(2)).toContainText(/Llegada.*Repetido.*EV-M1/s);
  await expect(entries.nth(3)).toContainText(/Llegada.*Aceptado.*EV-M1/s);
});

test('tras un rechazo se puede corregir el evento y enviarlo sin cambiarle el código', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const tools = await board.tools();
  await tools.getByLabel('Paciente').fill('PAC-901');
  const send = tools.getByRole('button', { name: 'Enviar evento' });
  await tools.getByLabel('Tipo').selectOption('Triage');
  const used = await tools.getByLabel('Código del evento').inputValue();
  await send.click();
  await expect(tools.getByLabel('Código del evento')).not.toHaveValue(used);

  await tools.getByLabel('Tipo').selectOption('Llegada');
  await send.click();
  await expect(tools.getByText(/^Se registró la llegada de PAC-901/)).toBeVisible();
});

test('mientras se envía un evento se puede escribir el paciente siguiente', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const tools = await board.tools();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/eventos', async (route) => {
    await held;
    await route.continue();
  });
  const patient = tools.getByLabel('Paciente');
  await sendEvent(tools, { type: 'Llegada', patient: 'PAC-901', id: 'EV-M1' });
  await expect(tools.getByRole('button', { name: 'Enviando' })).toBeVisible();
  await patient.fill('PAC-902');
  release();

  await expect(tools.getByText(/^Se registró la llegada de PAC-901/)).toBeVisible();
  await expect(patient).toHaveValue('PAC-902');
  // El evento siguiente ya trae otro código: enviarlo no repite el anterior.
  await expect(tools.getByLabel('Código del evento')).not.toHaveValue('EV-M1');
});

test('un triage sin llegada queda «Por aclarar», y se resuelve con la hora en que llegó', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn, 'triage');
  await turn.sendTriageWithoutArrival('PAC-902');

  const pending = board.unresolved.getByRole('listitem').filter({ hasText: 'PAC-902' });
  await expect(pending).toContainText('C2');
  await expect(board.urgent).toContainText('Por aclarar');
  await pending.getByRole('button', { name: /^Registrar su llegada de las 09:50/ }).click();
  await expect(pending).toHaveCount(0);
  await expect(board.header).not.toContainText('Por aclarar');
  await board.goTo('Cola');
  await expect(board.row('PAC-902')).toBeAttached();
  await expect(page.locator('#titulo')).toBeFocused();
});

test('un archivo con una línea mala carga las demás y dice cuál no se pudo leer', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  const tools = await board.tools();
  const arrival = { event_id: 'EV-L1', paciente_id: 'PAC-903', tipo: 'llegada' };
  const triage = { event_id: 'EV-L2', paciente_id: 'PAC-903', tipo: 'triage', categoria: 1 };
  const lines = [
    JSON.stringify({ ...arrival, fecha_hora: `${DAY}T06:55` }),
    '{"event_id": "EV-L9", "paciente_id":',
    JSON.stringify({ ...triage, fecha_hora: `${DAY}T07:00` }),
  ];
  await tools.getByLabel(/^Archivo JSON Lines/).setInputFiles({
    name: 'eventos.jsonl',
    mimeType: 'application/x-ndjson',
    buffer: Buffer.from(lines.join('\n')),
  });
  await tools.getByRole('button', { name: 'Enviar archivo' }).click();

  const result = tools.getByRole('status').filter({ hasText: 'leído' });
  await expect(result).toContainText('Aceptados: 2. Repetidos: 0.');
  await expect(result).toContainText('1 línea sin guardar, la 2:');
  await page.keyboard.press('Escape');
  await expect(board.row('PAC-903')).toContainText('Sigue');
});

test('en un turno vacío, una hora muy adelantada pregunta antes de mover el turno', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn(undefined, { datos: 'vacio', inicio: `${DAY}T08:00` });
  await board.open(turn);
  const tools = await board.tools();
  await tools.getByLabel('Paciente').fill('PAC-901');
  await tools.getByLabel('Hora', { exact: true }).fill(`${DAY}T09:30`);
  await tools.getByRole('button', { name: 'Enviar evento' }).click();
  await expect(tools.getByRole('alert')).toContainText(/el turno avanza 9\d min/);
  expect((await turn.board()).esperando_triage).toEqual([]);

  await tools.getByRole('button', { name: 'Avanzar el turno' }).click();
  await expect(tools.getByText(/^Se registró la llegada de PAC-901, a las 09:30/)).toBeVisible();
  await board.expectTime('09:30');
});
