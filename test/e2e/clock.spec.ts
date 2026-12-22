import { acceptanceExamples } from '../support/fixtures.ts';
import { DAY, expect, test } from './support.ts';

const examples = acceptanceExamples();

test('a las 11:05 y a las 12:00 muestra el orden oficial', async ({ page, board }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Abrir la jornada' }).click();

  await board.demo.getByRole('button', { name: 'Ir a las 11:05' }).click();
  await board.expectTime('11:05');
  const morning = examples.criterios_1_y_2.cola_esperada;
  const people = morning.map((row) => row.paciente_id);
  const shown = await board.patients();
  expect(shown.filter((patient) => people.includes(patient))).toEqual(people);
  for (const { paciente_id, categoria_efectiva, escalada, motivo } of morning) {
    const row = board.row(paciente_id);
    await expect(
      row.getByRole('cell', { name: `C${categoria_efectiva}`, exact: true }),
    ).toBeVisible();
    await expect(row.getByText('Escalada')).toHaveCount(escalada ? 1 : 0);
    // La etiqueta y su explicación juntas dicen lo mismo que el motivo oficial.
    if (motivo) {
      await expect(row).toContainText(new RegExp(motivo.replace(': ', '\\s*'), 'i'));
    }
  }

  await board.demo.getByRole('button', { name: 'Ir a las 12:00' }).click();
  await board.expectTime('12:00');
  const noon = examples.dia_completo.cola_esperada;
  await expect(board.rows).toHaveCount(noon.length);
  expect(await board.patients()).toEqual(noon.map((row) => row.paciente_id));
  for (const [index, { paciente_id, categoria_efectiva, escalada }] of noon.entries()) {
    const row = board.rows.nth(index);
    await expect(row.getByRole('cell').first()).toHaveText(String(index + 1));
    await expect(row.getByRole('cell').nth(1)).toHaveText(`C${categoria_efectiva}`);
    await expect(row.getByText('Escalada'), paciente_id).toHaveCount(escalada ? 1 : 0);
  }
  await expect(board.next).toContainText(`Sigue ${noon[0]?.paciente_id}`);
});

test('reproduce la jornada al ritmo elegido y se detiene al pausar', async ({ board, newTurn }) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  await board.demo.getByLabel('Ritmo').selectOption('15 min por segundo');
  await board.demo.getByRole('button', { name: 'Reproducir' }).click();
  await expect(board.header).toContainText('15 min por segundo');

  // Llegan personas nuevas sin tocar nada: PAC-102 está en la cola de las 10:05 a las 12:30.
  await expect(board.row('PAC-102')).toBeVisible({ timeout: 15_000 });

  await board.demo.getByRole('button', { name: 'Pausar' }).click();
  await expect(board.header).toContainText('Reloj en pausa');
  await expect(board.demo.getByRole('button', { name: 'Reproducir' })).toBeVisible();
  const { reloj } = await turn.board();
  expect(reloj.estado).toBe('en_pausa');
  await board.expectTime(reloj.hora.slice(11));
});

test('el botón de pausar no se corre cuando llega gente sin triage', async ({ board, newTurn }) => {
  const turn = await newTurn('09:50');
  await board.open(turn);
  const button = board.demo.getByRole('button', { name: 'Reproducir' });
  const before = await button.boundingBox();
  const { reloj } = await turn.board();
  for (const patient of ['PAC-901', 'PAC-902', 'PAC-903']) {
    await turn.send({
      event_id: `EV-${patient}`,
      paciente_id: patient,
      tipo: 'llegada',
      fecha_hora: reloj.hora,
    });
  }
  await expect(board.untriaged).toHaveAccessibleName(/[3-9]$/);
  expect(await button.boundingBox()).toEqual(before);
});

test('«Avanzar hasta» acepta 11:05 tecleado, aunque al escribir pase por horas ya vividas', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const until = board.demo.getByLabel('Avanzar hasta');
  await until.focus();
  // Día, mes y año; después viene la hora.
  for (let part = 0; part < 3; part += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.type('1105');
  await expect(until).toHaveValue(`${DAY}T11:05`);

  await page.keyboard.press('Enter');
  await board.expectTime('11:05');
  await expect(board.row('PAC-103')).toBeVisible();
});
