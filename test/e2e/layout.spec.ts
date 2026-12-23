import type { Page } from '@playwright/test';
import {
  BOX_TIMEOUT,
  type BoardPage,
  coveredFocus,
  cutTexts,
  doubleText,
  expect,
  sidewaysOverflow,
  type Turn,
  test,
  type ViewName,
} from './support.ts';

const NARROW = { width: 360, height: 780 };
const VIEWS: ViewName[] = ['Cola', 'Triage', 'En atención', 'Historial'];
const SECTIONS = ['avisos', 'recibido', 'cambios', 'metricas', 'corte'];

/** Con todo lo que puede ocupar lugar: pendientes, por aclarar, boxes con gente y escaladas. */
async function crowd(turn: Turn): Promise<void> {
  await turn.startCare('PAC-223', 'BOX-2');
  await turn.setBedSystemDown(true);
  await turn.requestBox('PAC-204');
  await turn.requestBox('PAC-221');
  await turn.sendTriageWithoutArrival('PAC-902');
  await expect.poll(async () => (await turn.board()).resumen.pendientes_de_box).toBe(2);
}

for (const { name, double } of [
  { name: 'a 360 px', double: false },
  { name: 'a 360 px con el texto al 200 %', double: true },
]) {
  test.describe(name, () => {
    test.use({ viewport: NARROW });

    test.beforeEach(async ({ page }) => {
      if (double) await doubleText(page);
    });

    test('el inicio no obliga a desplazarse hacia el lado', async ({ page, board }) => {
      await page.goto('/');
      await expect(board.startTitle).toBeVisible();
      for (const more of await page.locator('summary').all()) await more.click();
      expect(await sidewaysOverflow(page, NARROW.width)).toEqual([]);
    });

    test('ninguna vista obliga a desplazarse hacia el lado', async ({ page, board, newTurn }) => {
      const turn = await newTurn('11:05');
      await crowd(turn);
      await board.open(turn);
      // Ni todos los avisos a la vez sacan de la primera vista a quien sigue.
      if (!double) await expect(board.rows.first()).toBeInViewport({ ratio: 1 });
      for (const view of VIEWS) {
        await board.goTo(view);
        expect(await sidewaysOverflow(page, NARROW.width), view).toEqual([]);
      }
      await board.goTo('Cola');
      await board.openPatient('PAC-204');
      expect(await sidewaysOverflow(page, NARROW.width), 'panel').toEqual([]);
      await board.dialog.getByRole('button', { name: 'Elegir box' }).click();
      await board.choose(/^BOX-2/);
      expect(await sidewaysOverflow(page, NARROW.width), 'pasar').toEqual([]);
      await page.keyboard.press('Escape');
      await board.goOffline();
      expect(await sidewaysOverflow(page, NARROW.width), 'sin conexión').toEqual([]);
    });

    test('las secciones de Historial y «Más» no obligan a desplazarse hacia el lado', async ({
      page,
      board,
      newTurn,
    }) => {
      const turn = await newTurn('11:05');
      await crowd(turn);
      await board.open(turn);
      await board.openMore();
      expect(await sidewaysOverflow(page, NARROW.width), 'Más').toEqual([]);
      for (const section of SECTIONS) {
        await page.goto(`/historial/${section}`);
        await expect(board.title).toBeAttached();
        await expect(page.getByText('Cargando')).toHaveCount(0);
        expect(await sidewaysOverflow(page, NARROW.width), section).toEqual([]);
      }
      await expect(page.getByRole('table')).toBeVisible();
    });
  });
}

/** Lo que no debe cambiar de lugar ni de tamaño: el marco y el comienzo de cada zona. */
function frame(page: BoardPage['page']): Promise<string[]> {
  return page.evaluate(() => {
    // En teléfono los boxes son una sola lista que se desplaza: su contenido no es marco.
    const isListed = (element: Element) => {
      for (let box = element.parentElement; box; box = box.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return true;
      }
      return false;
    };
    return [
      '.header',
      '.panel',
      '.panel > header + *',
      '.panel > footer',
      '.chips',
      '.tiles',
      '.tile',
      '.box',
      '.demo',
      '.bottom',
    ].flatMap((selector) =>
      [...document.querySelectorAll(selector)]
        .filter((element) => !isListed(element))
        .map((element, index) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const box = [x, y, width, height].map((value) => Math.round(value * 2) / 2);
          return `${selector}[${index}] ${box.join(' ')}`;
        }),
    );
  });
}

for (const speed of [1, 5] as const) {
  test(`a ${speed} min por segundo el marco no cambia de lugar ni de tamaño`, async ({
    page,
    board,
    newTurn,
  }) => {
    test.slow();
    for (const [view, start] of [
      ['Cola', '10:20'],
      ['Triage', '11:20'],
      ['Boxes', '12:20'],
    ] as const) {
      const turn = await newTurn(start);
      await board.open(turn, view.toLowerCase());
      await page.evaluate(() => document.fonts.ready);
      await turn.put('/reloj', { accion: 'reproducir', velocidad: speed });
      await expect(board.header).toHaveAttribute('data-health', 'ok');
      const before = await frame(page);
      expect(before.length).toBeGreaterThanOrEqual(3);
      for (let look = 0; look < 12; look += 1) {
        await page.waitForTimeout(300);
        expect(await frame(page), view).toEqual(before);
      }
    }
  });
}

test('en cada estado del turno el encabezado y la lista conservan su lugar', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const place = () =>
    page.evaluate(() =>
      ['.header', '.panel', '.panel > .scroll'].map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box && [selector, box.x, box.y, box.width, box.height].join(' ');
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const paused = await place();
  await turn.setBedSystemDown(true);
  for (const patient of ['PAC-204', 'PAC-221', 'PAC-223']) await turn.requestBox(patient);
  await expect(board.header).toContainText('Camas no responde', { timeout: BOX_TIMEOUT });
  expect(await place(), 'camas').toEqual(paused);
  await turn.put('/reloj', { accion: 'reproducir', velocidad: 'real' });
  await expect(board.header).toHaveAttribute('data-health', 'ok');
  expect(await place(), 'en marcha').toEqual(paused);
  await board.goOffline();
  expect(await place(), 'sin datos').toEqual(paused);
});

test.describe('a 768 px', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('al recorrer la página con el teclado, nada tapa lo que tiene el foco', async ({
    page,
    board,
    newTurn,
  }) => {
    // Cada tecla se mide y se graba en la traza: con el equipo ocupado tarda.
    test.slow();
    const turn = await newTurn('11:05');
    await crowd(turn);
    await board.open(turn);
    const covered: string[] = [];
    const look = async () => {
      const hidden = await coveredFocus(page);
      if (hidden) covered.push(hidden);
    };
    await board.code((await board.patients())[0] ?? '').focus();
    for (let press = 0; press < 20; press += 1) {
      await page.keyboard.press('ArrowDown');
      await look();
    }
    for (let press = 0; press < 18; press += 1) {
      await page.keyboard.press('ArrowUp');
      await look();
    }
    const skipLink = page.getByRole('link', { name: 'Ir a la cola' });
    for (let press = 0; press < 60; press += 1) {
      await page.keyboard.press('Shift+Tab');
      await look();
      if (await skipLink.evaluate((link) => link === document.activeElement)) break;
    }
    await expect(skipLink).toBeFocused();
    expect(covered).toEqual([]);
  });
});

test('ni pedir box ni lo que responda camas cambian el alto de las filas', async ({
  page,
  board,
  newTurn,
}) => {
  const turn = await newTurn('11:05');
  await board.open(turn);
  const heights = () =>
    page
      .locator('.queue tbody tr')
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  await page.evaluate(() => document.fonts.ready);
  const before = await heights();

  await turn.setBedSystemDown(true);
  for (const patient of ['PAC-204', 'PAC-221', 'PAC-223']) await turn.requestBox(patient);
  await expect(board.row('PAC-223')).toContainText('Elegir box');
  expect(await heights()).toEqual(before);
});

/** Filas completas a la vista, y títulos, que pide cada pantalla. */
for (const { width, height, rows } of [
  { width: 1440, height: 900, rows: 10 },
  { width: 1280, height: 720, rows: 7 },
  { width: 360, height: 740, rows: 4 },
]) {
  test(`a ${width} x ${height} se ven al menos ${rows} filas enteras y la página no se desplaza`, async ({
    page,
    board,
    newTurn,
  }) => {
    await page.setViewportSize({ width, height });
    await board.open(await newTurn('17:14'));
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate(() => {
      const list = document.querySelector('.v-cola .scroll')?.getBoundingClientRect();
      if (!list) return 0;
      return [...document.querySelectorAll('[data-row]')].filter((row) => {
        const box = row.getBoundingClientRect();
        return box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
      }).length;
    });
    expect(seen).toBeGreaterThanOrEqual(rows);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(0);
  });
}

test('al 200 % en un portátil se alcanza y se pulsa la primera fila', async ({
  page,
  board,
  newTurn,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await board.open(await newTurn('11:05'));
  const [first = ''] = await board.patients();
  await board.code(first).click();
  await expect(board.dialog).toHaveAccessibleName(first);
});

/** Lo escrito que se sale de su propio lugar, y por eso queda encima de otra cosa. */
function spilled(page: Page, selector: string) {
  return page
    .locator(selector)
    .evaluateAll((all) =>
      all
        .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
        .map((e) => e.textContent),
    );
}

for (const width of [360, 768, 1280]) {
  test(`a ${width} px, en «En atención» nadie queda encima de otra persona ni de otro box`, async ({
    page,
    board,
    newTurn,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    // A esta hora la jornada tiene boxes con más de una persona: faltan salidas por registrar.
    await board.open(await newTurn('11:05'), 'boxes');
    const bottoms = (selector: string) =>
      page.locator(selector).evaluateAll((all) =>
        all.map((element) => {
          const { x, top, bottom } = element.getBoundingClientRect();
          return { x: Math.round(x), top, bottom };
        }),
      );
    for (const selector of ['[data-card]', '[data-card] [data-row]']) {
      const boxes = await bottoms(selector);
      expect(boxes.length).toBeGreaterThanOrEqual(8);
      for (const [index, { x, bottom }] of boxes.entries()) {
        const below = boxes.slice(index + 1).find((other) => other.x === x);
        if (below) expect(below.top, selector).toBeGreaterThanOrEqual(bottom - 1);
      }
    }
    const parts = '[data-card] > header, [data-card] [data-row], [data-card] [data-row] > .who';
    expect(await spilled(page, parts)).toEqual([]);
  });
}

for (const { width, height } of [
  { width: 360, height: 740 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
]) {
  test(`a ${width} px, con camas caído o el turno terminado, cada texto queda en su lugar`, async ({
    page,
    board,
    newTurn,
  }) => {
    test.slow();
    await page.setViewportSize({ width, height });
    const turn = await newTurn('12:00');
    await turn.setBedSystemDown(true);
    // Quien sigue: subió por espera y además queda pendiente, lo más largo que lleva una fila.
    for (const patient of ['PAC-204', 'PAC-221', 'PAC-223']) await turn.requestBox(patient);
    await board.open(turn);
    await expect(board.header).toContainText('Camas no responde', { timeout: BOX_TIMEOUT });
    await expect(board.row('PAC-204')).toContainText('pendiente de box');
    expect(await spilled(page, '.queue .row, .queue .row > *, .tile, .tile > *')).toEqual([]);
    // El motivo de la subida tiene su lugar: no se repite como aviso de la fila.
    await expect(board.queue.locator('.mark', { hasText: 'sube a' })).toHaveCount(0);

    await turn.put('/reloj', { accion: 'avanzar', hasta: '2026-12-17T06:00' });
    for (const view of ['Triage', 'En atención', 'Cola'] as const) {
      await board.goTo(view);
      await expect(board.ended).toBeVisible();
      const parts = '.ended, .ended > *, .queue .row > *, .tile, .tile > *';
      expect(await spilled(page, parts), view).toEqual([]);
    }

    // Extendido: vuelven los botones, hay boxes sin salidas y PAC-204 espera uno de ellos.
    await turn.post('/extension', { fin: '2026-12-17T06:00' });
    await expect(board.ended).toBeHidden();
    expect(await spilled(page, '.queue .row > *, .tile, .tile > *'), 'extendido').toEqual([]);
  });
}

test('en un teléfono, la respuesta a una llegada cabe en el título de la lista', async ({
  page,
  board,
  newTurn,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await board.open(await newTurn('11:05'), 'triage');
  await page.getByRole('form', { name: 'Registrar llegada' }).getByRole('textbox').fill('PAC-901');
  await page.getByRole('button', { name: 'Registrar llegada' }).click();
  const header = page.locator('.panel > header', { hasText: 'PAC-901 llegó a las 11:05' });
  await expect(header).toBeVisible();
  expect(await spilled(page, '.panel > header, .panel > header > *')).toEqual([]);
});

/** Todo lo que puede alargar un texto a la vez: cifras de dos dígitos, avisos y pendientes. */
async function longest(turn: Turn): Promise<void> {
  const [a = '', b = '', c = '', d = ''] = (await turn.board()).cola.map((row) => row.paciente_id);
  const box = await turn.assign(a);
  await turn.startCare(b, box);
  await turn.setBedSystemDown(true);
  await Promise.all([turn.requestBox(c), turn.requestBox(d)]);
  await turn.sendTriageWithoutArrival('PAC-902');
  for (let code = 910; code < 920; code += 1) await turn.receive(`PAC-${code}`, 2);
  for (let code = 920; code < 924; code += 1) {
    await turn.post(`/pacientes/PAC-${code}/llegada`, {});
  }
  await turn.advance('17:40');
}

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 768, height: 1024 },
  { width: 360, height: 740 },
]) {
  test(`a ${width} px ningún texto a la vista queda cortado, en ninguna vista`, async ({
    page,
    board,
    newTurn,
  }) => {
    test.slow();
    await page.setViewportSize({ width, height });
    const turn = await newTurn('17:14');
    await longest(turn);
    const look = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect.soft(await cutTexts(page), name).toEqual([]);
    };
    await board.open(turn);
    for (const view of VIEWS) {
      await board.goTo(view);
      await look(view);
    }
    for (const section of SECTIONS) {
      await page.goto(`/historial/${section}`);
      await expect(board.title).toBeAttached();
      await expect(page.getByText('Cargando')).toHaveCount(0);
      await look(section);
    }
    await page.goto('/personal');
    await expect(page.getByRole('region', { name: 'Sigue' })).toBeVisible();
    await look('personal');

    await page.goto('/');
    await expect(board.rows.first()).toBeVisible();
    const [first = ''] = await board.patients();
    await board.openPatient(first);
    await look('panel');
    await board.dialog.getByRole('button', { name: 'Elegir box' }).first().click();
    await look('pasar');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await (await board.tools()).getByLabel('Paciente').waitFor();
    await look('demostración');
    await page.keyboard.press('Escape');
    await board.goOffline();
    await look('sin conexión');
    await board.goOnline();
    await turn.put('/reloj', { accion: 'avanzar', hasta: '2026-12-17T06:00' });
    for (const view of VIEWS) {
      await page.goto('/');
      await board.goTo(view);
      await expect(board.header).toHaveAttribute('data-health', 'ended');
      await look(`${view}, terminado`);
    }
    await page.goto('/personal');
    await expect(board.header).toHaveAttribute('data-health', 'ended');
    await look('personal, terminado');
  });
}
