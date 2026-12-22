import { acceptanceExamples } from '../support/fixtures.ts';
import { DAY, expect, test } from './support.ts';

const examples = acceptanceExamples();

test('a las 11:05 y a las 12:00 muestra el orden oficial', async ({ page, board }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ver la jornada de ejemplo' }).click();
  await expect(page.getByText('La jornada parte a las 06:00, sin nadie.')).toBeVisible();

  await page.getByRole('main').getByRole('button', { name: 'Ir a las 11:05' }).click();
  await board.expectTime('11:05');
  const morning = examples.criterios_1_y_2.cola_esperada;
  const people = morning.map((row) => row.paciente_id);
  const shown = await board.patients();
  expect(shown.filter((patient) => people.includes(patient))).toEqual(people);

  const controls = await board.controls();
  await controls.getByRole('button', { name: 'Ir a las 12:00' }).click();
  await board.expectTime('12:00');
  if (await board.isNarrow()) await page.keyboard.press('Escape');
  const noon = examples.dia_completo.cola_esperada;
  await expect(board.rows).toHaveCount(noon.length);
  expect(await board.patients()).toEqual(noon.map((row) => row.paciente_id));

  // Cada fila está bajo el título de la categoría con que se la atiende, con su lugar y su motivo.
  const groups = await board.queue.locator('tbody tr').evaluateAll((rows) => {
    let title = '';
    return rows.flatMap((row) => {
      if (!row.hasAttribute('data-row')) title = row.textContent ?? '';
      return row.hasAttribute('data-row')
        ? [{ title, place: row.querySelector('td')?.textContent ?? '' }]
        : [];
    });
  });
  for (const [index, { paciente_id, categoria_efectiva, escalada }] of noon.entries()) {
    expect(groups[index]?.title, paciente_id).toContain(`Se atienden como C${categoria_efectiva}`);
    expect(groups[index]?.place).toBe(index === 0 ? 'Sigue' : String(index + 1));
    await expect(board.row(paciente_id).getByText('subió por espera')).toHaveCount(
      escalada ? 1 : 0,
    );
  }
});

test('reproduce la jornada al ritmo elegido y se detiene al pausar', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('10:00');
  await board.open(turn);
  const controls = await board.controls();
  await controls.getByLabel('Ritmo').selectOption('5 min por segundo');
  await controls.getByRole('button', { name: 'Reproducir' }).click();
  await expect(board.header).toContainText('5 min/s');

  if (await board.isNarrow()) await page.keyboard.press('Escape');

  // Llegan personas nuevas sin tocar nada: PAC-102 está en la cola de las 10:05 a las 12:30.
  await expect(board.row('PAC-102')).toBeAttached({ timeout: 15_000 });

  const pause = (await board.controls()).getByRole('button', { name: 'Pausar' });
  await pause.click();
  await expect(controls.getByRole('button', { name: 'Reproducir' })).toBeFocused();
  if (await board.isNarrow()) await page.keyboard.press('Escape');
  await expect(board.header).toContainText('En pausa');
  await expect(board.strip).toContainText('En pausa');
  const { reloj } = await turn.board();
  expect(reloj.estado).toBe('en_pausa');
  await board.expectTime(reloj.hora.slice(11));
});

test('«Avanzar hasta» acepta 11:05 tecleado, aunque al escribir pase por horas ya vividas', async ({
  page,
  board,
  newTurn,
}) => {
  await board.open(await newTurn('09:50'));
  const until = (await board.tools()).getByLabel('Fecha y hora');
  await until.focus();
  // Día, mes y año; después viene la hora.
  for (let part = 0; part < 3; part += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.type('1105');
  await expect(until).toHaveValue(`${DAY}T11:05`);

  await page.keyboard.press('Enter');
  await board.expectTime('11:05');
  await expect(board.row('PAC-103')).toBeAttached();
});

test('la jornada se detiene donde terminan sus eventos, lo dice y se puede seguir', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('18:30');
  await board.open(turn);
  await (await board.controls()).getByRole('button', { name: 'Reproducir' }).click();
  if (await board.isNarrow()) await page.keyboard.press('Escape');
  await expect(board.strip).toContainText(/18:37/, { timeout: 15_000 });
  await expect(board.header).toContainText('Terminó');
  await page.reload();
  await expect(board.strip).toContainText(/18:37/);

  await (await board.controls())
    .getByRole('button', { name: 'Seguir después de las 18:37' })
    .click();
  await expect(board.header).not.toContainText('Terminó');
  await turn.advance('20:00');
  await expect(page.getByText('La jornada no tiene eventos desde las 18:37.')).toBeAttached();
});
