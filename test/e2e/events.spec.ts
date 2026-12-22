import { type BoardPage, DAY, expect, test } from './support.ts';

interface Draft {
  type: string;
  patient: string;
  id: string;
  category?: string;
}

async function fillEvent({ demo }: BoardPage, { type, patient, id, category }: Draft) {
  await demo.getByLabel('Tipo').selectOption(type);
  await demo.getByLabel('Paciente').fill(patient);
  if (category) await demo.getByLabel('Categoría').selectOption(category);
  await demo.getByLabel('Código del evento').fill(id);
}

async function sendEvent(board: BoardPage, draft: Draft) {
  await fillEvent(board, draft);
  await board.demo.getByRole('button', { name: 'Enviar evento' }).click();
}

test('un evento aceptado, repetido o rechazado dice su resultado y queda en el registro', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.unfold('Enviar un evento');
  await board.unfold('Eventos recibidos');
  const result = board.demo.getByRole('status').filter({ hasText: 'EV-M' });
  const received = page.getByRole('group').filter({ hasText: 'Eventos recibidos' });

  const arrival = { type: 'Llegada', patient: 'PAC-901', id: 'EV-M1' };
  await sendEvent(board, arrival);
  await expect(result).toHaveText('EV-M1: aceptado.');
  await expect(board.untriaged.getByRole('button', { name: 'PAC-901' })).toBeVisible();

  await sendEvent(board, arrival);
  await expect(result).toHaveText('EV-M1: repetido.');

  await sendEvent(board, { type: 'Alta', patient: 'PAC-901', id: 'EV-M2' });
  await expect(result).toHaveText(/^EV-M2: rechazado\. \S/);

  await sendEvent(board, { type: 'Triage', patient: 'PAC-901', id: 'EV-M3', category: 'C1' });
  await expect(result).toHaveText('EV-M3: aceptado.');
  await expect(board.next).toContainText('Sigue PAC-901');
  await expect(board.untriaged.getByRole('button', { name: 'PAC-901' })).toHaveCount(0);

  const entries = received.getByRole('listitem').filter({ hasText: 'PAC-901' });
  await expect(entries).toHaveCount(4);
  await expect(entries.nth(0)).toContainText(/Triage.*Aceptado.*EV-M3/s);
  await expect(entries.nth(1)).toContainText(/Alta.*Rechazado.*EV-M2/s);
  await expect(entries.nth(2)).toContainText(/Llegada.*Repetido.*EV-M1/s);
  await expect(entries.nth(3)).toContainText(/Llegada.*Aceptado.*EV-M1/s);
});

test('tras un rechazo se puede corregir el evento y enviarlo sin cambiarle el código', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.unfold('Enviar un evento');
  await board.demo.getByLabel('Paciente').fill('PAC-901');
  const send = board.demo.getByRole('button', { name: 'Enviar evento' });
  await board.demo.getByLabel('Tipo').selectOption('Triage');
  await send.click();
  await expect(board.demo.getByText(/^EV-\S+: rechazado\./)).toBeVisible();

  await board.demo.getByLabel('Tipo').selectOption('Llegada');
  await send.click();
  await expect(board.demo.getByText(/^EV-\S+: aceptado\./)).toBeVisible();
});

test('mientras se envía un evento se puede escribir el paciente siguiente', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.unfold('Enviar un evento');
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/eventos', async (route) => {
    await held;
    await route.continue();
  });
  const patient = board.demo.getByLabel('Paciente');
  await sendEvent(board, { type: 'Llegada', patient: 'PAC-901', id: 'EV-M1' });
  await expect(board.demo.getByRole('button', { name: 'Enviando' })).toBeVisible();
  await patient.fill('PAC-902');
  release();

  await expect(board.demo.getByText('EV-M1: aceptado.')).toBeVisible();
  await expect(patient).toHaveValue('PAC-902');
  // El evento siguiente ya trae otro código: enviarlo no repite el anterior.
  await expect(board.demo.getByLabel('Código del evento')).not.toHaveValue('EV-M1');
});

test('un triage sin llegada queda «Por aclarar» hasta que llega el evento que falta', async ({
  board,
  newTurn,
}) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  await turn.sendTriageWithoutArrival('PAC-902');

  const pending = board.unresolved.getByRole('listitem').filter({ hasText: 'PAC-902' });
  await expect(pending).toContainText('tiene triage C2');
  await expect(pending).toContainText('pero no su llegada');
  await expect(pending).toContainText('EV-TRIAGE-PAC-902');
  await expect(board.band).toContainText('Por aclarar');
  await expect(board.row('PAC-902')).toHaveCount(0);

  await turn.send({
    event_id: 'EV-LLEGADA-PAC-902',
    paciente_id: 'PAC-902',
    tipo: 'llegada',
    fecha_hora: `${DAY}T09:40`,
  });
  await expect(board.row('PAC-902')).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(board.band).toHaveCount(0);
});

test('un archivo con una línea mala carga las demás y dice cuál no se pudo leer', async ({
  board,
  newTurn,
}) => {
  await board.open(await newTurn('07:00'));
  await board.unfold('Cargar un archivo de eventos');
  const arrival = { event_id: 'EV-L1', paciente_id: 'PAC-903', tipo: 'llegada' };
  const triage = { event_id: 'EV-L2', paciente_id: 'PAC-903', tipo: 'triage', categoria: 1 };
  const lines = [
    JSON.stringify({ ...arrival, fecha_hora: `${DAY}T06:55` }),
    '{"event_id": "EV-L9", "paciente_id":',
    JSON.stringify({ ...triage, fecha_hora: `${DAY}T07:00` }),
  ];
  await board.demo.getByLabel(/^Archivo JSON Lines/).setInputFiles({
    name: 'eventos.jsonl',
    mimeType: 'application/x-ndjson',
    buffer: Buffer.from(lines.join('\n')),
  });
  await board.demo.getByRole('button', { name: 'Enviar archivo' }).click();

  const result = board.demo.getByRole('status').filter({ hasText: 'recibidos' });
  await expect(result).toContainText('2 aceptados, 0 repetidos y 0 rechazados.');
  await expect(result).toContainText('1 línea sin leer; la primera es la 2:');
  await expect(board.next).toContainText('Sigue PAC-903');
});
