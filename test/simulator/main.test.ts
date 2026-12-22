import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { drawAttempt } from '../../src/simulator/draws.ts';
import { assign, assignments, temporaryDirectory } from './support.ts';

const main = fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url));

function run(...options: string[]) {
  const child = spawn(process.execPath, [main, ...options]);
  const closed = once(child, 'close');
  // Espera el cierre: en Windows, un archivo abierto no se puede borrar.
  onTestFinished(async () => {
    child.kill();
    await closed;
  });
  return child;
}

test('parte solo, informa su dirección y usa la semilla, la escala y el archivo indicados', async () => {
  const database = join(temporaryDirectory(), 'camas.sqlite');
  const options = ['--port=0', '--seed=2', '--time-scale=0', `--database=${database}`];
  const [line] = await once(run(...options).stdout, 'data');
  const url = String(/http:\S+/.exec(String(line))?.[0]);

  // Con la semilla por omisión fallaría, y a escala real la prueba vencería antes de la respuesta.
  const isUseful = (key: string) => {
    const { fails, latencyMs } = drawAttempt(2, key, 1);
    return drawAttempt(1, key, 1).fails && !fails && latencyMs > 5_500;
  };
  let key = 'x';
  while (!isUseful(key)) key += 'x';
  expect((await assign(url, key)).status).toBe(200);
  expect(await assignments(url)).toHaveLength(1);
  expect(existsSync(database)).toBe(true);
});

test.each([
  ['una escala negativa', '--time-scale=-1', 'debe ser un número'],
  ['una semilla que no es número', '--seed=uno', 'debe ser un número'],
  ['un puerto vacío', '--port=', 'debe ser un número'],
  ['una opción que no existe', '--otra=1', '--otra'],
])('con %s explica el problema y termina con error', async (_, option, message) => {
  const child = run(option);
  let errors = '';
  child.stderr.on('data', (chunk) => {
    errors += chunk;
  });
  const [code] = await once(child, 'close');
  expect(code).toBe(1);
  expect(errors).toContain(message);
});
