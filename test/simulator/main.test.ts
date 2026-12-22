import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';

const main = fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url));

function run(...options: string[]) {
  const child = spawn(process.execPath, [main, ...options]);
  onTestFinished(() => void child.kill());
  return child;
}

test('parte solo, informa su dirección y cumple el contrato', async () => {
  const [line] = await once(run('--port', '0', '--time-scale', '0').stdout, 'data');
  const url = /http:\S+/.exec(String(line))?.[0];
  const reply = await fetch(`${url}/estado`);
  expect(await reply.json()).toEqual({ asignaciones: [] });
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
