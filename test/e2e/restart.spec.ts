import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type APIRequestContext, request } from '@playwright/test';
import type { Board } from '../../src/contract.ts';
import { startSimulator } from '../../src/simulator/server.ts';
import { expect, Turn, test } from './support.ts';

/** Un servicio propio de la prueba, con sus datos en archivo, para poder cortarlo y revivirlo. */
async function startService(port: number, folder: string, bedUrl: string) {
  const service = spawn(process.execPath, ['src/main.ts'], {
    env: {
      ...process.env,
      URGENCIA_PORT: String(port),
      URGENCIA_DB: `${folder}/urgencia.sqlite`,
      URGENCIA_BED_URL: bedUrl,
      URGENCIA_BED_TIME_SCALE: '0.1',
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const [line] = await once(service.stdout, 'data');
  const url = String(line).match(/http:\S+/)?.[0];
  if (!url) throw new Error(`El servicio no partió: ${line}`);
  return { service, url };
}

/** Sin aviso, como un corte de luz. */
async function kill(service: ChildProcess): Promise<void> {
  if (service.exitCode !== null || service.signalCode !== null) return;
  const gone = once(service, 'exit');
  service.kill('SIGKILL');
  await gone;
}

test('si el servicio se corta y vuelve con la pantalla abierta, todo sigue donde estaba', async ({
  page,
  board,
}, testInfo) => {
  test.slow();
  const folder = testInfo.outputDir;
  // Camas sigue en marcha: es otro sistema.
  const beds = await startSimulator({
    seed: 1,
    timeScale: 0.1,
    database: ':memory:',
    host: '127.0.0.1',
    port: 0,
  });
  let running = await startService(0, folder, beds.url);
  const { url } = running;
  let api: APIRequestContext | undefined;
  try {
    api = await request.newContext({ baseURL: url });
    const opened = await api.post('/api/turnos', { data: { datos: 'oficial' } });
    const turn = new Turn(api, ((await opened.json()) as Board).turno.turno_id);
    await turn.advance('09:50');
    await turn.setBedSystemDown(true);
    await turn.requestBox('PAC-221');
    await page.goto(`${url}/#turno=${turn.id}`);
    await expect(board.row('PAC-221')).toContainText('pendiente de box');
    const patients = await board.patients();
    const other = patients.find((id) => id !== 'PAC-221') ?? '';
    const button = board
      .row(other)
      .locator('.cta')
      .getByRole('button', { name: new RegExp(`^(Pedir box|Pasar a un box…), ${other}$`) });

    await kill(running.service);
    await expect(board.header).toHaveAttribute('data-health', 'stale', { timeout: 30_000 });
    expect(await board.patients()).toEqual(patients);
    await expect(button).toHaveAttribute('aria-disabled', 'true');

    running = await startService(Number(new URL(url).port), folder, beds.url);
    await (await board.openMore()).getByRole('button', { name: 'Reintentar la conexión' }).click();
    await expect(board.header).not.toHaveAttribute('data-health', 'stale');
    await page.keyboard.press('Escape');
    await board.expectTime('09:50');
    expect(await board.patients()).toEqual(patients);
    await expect(board.row('PAC-221')).toContainText('pendiente de box');
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');

    // La pantalla no quedó congelada: muestra lo que pasa en el servicio nuevo.
    await turn.advance('11:05');
    await board.expectTime('11:05');
    await expect(board.row('PAC-103')).toBeAttached();
  } finally {
    await api?.dispose();
    await kill(running.service);
    await beds.close();
  }
});
