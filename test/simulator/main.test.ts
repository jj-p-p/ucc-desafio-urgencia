import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { drawAttempt } from '../../src/simulator/draws.ts';
import { assign, assignments, send, temporaryDirectory, until } from './support.ts';

const main = fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url));

/** Partir un proceso puede tardar varios segundos en un equipo ocupado. */
const PROCESS_TIMEOUT_MS = 30_000;

describe('en su propio proceso', () => {
  function run(...options: string[]) {
    const child = spawn(process.execPath, [main, ...options]);
    onTestFinished(() => void child.kill());
    return child;
  }

  test(
    'parte solo, informa su dirección y cumple el contrato',
    async () => {
      const [line] = await once(run('--port=0').stdout, 'data');
      const url = /http:\S+/.exec(String(line))?.[0];
      expect(await assignments(String(url))).toEqual([]);
    },
    PROCESS_TIMEOUT_MS,
  );

  test(
    'con una opción que no existe explica el problema y termina con error',
    async () => {
      const child = run('--otra=1');
      let errors = '';
      child.stderr.on('data', (chunk) => {
        errors += chunk;
      });
      const [code] = await once(child, 'close');
      expect(code).toBe(1);
      expect(errors).toContain('--otra');
    },
    PROCESS_TIMEOUT_MS,
  );
});

describe('opciones y señales, en el proceso de la prueba', () => {
  /** Importar el archivo lo ejecuta. Devuelve lo que escribió. */
  async function execute(...options: string[]) {
    const { argv, exitCode } = process;
    onTestFinished(() => {
      process.argv = argv;
      process.exitCode = exitCode;
    });
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    process.argv = [process.execPath, main, ...options];
    vi.resetModules();
    await import('../../src/simulator/main.ts');
    return { output: output.mock.calls.join(), errors: errors.mock.calls.join() };
  }

  async function start(...options: string[]): Promise<string> {
    // Cierra el simulador, si la prueba no lo hizo, y retira lo que escucha las señales.
    onTestFinished(() => {
      process.emit('SIGTERM');
      process.emit('SIGINT');
    });
    const { output } = await execute('--port=0', ...options);
    return String(/http:\S+/.exec(output)?.[0]);
  }

  test('usa la semilla, la escala y el archivo indicados', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const database = join(temporaryDirectory(), 'camas.sqlite');
    const url = await start('--seed=2', '--time-scale=0', `--database=${database}`);

    let key = 'x';
    while (!drawAttempt(1, key, 1).fails || drawAttempt(2, key, 1).fails) key += 'x';
    const reply = assign(url, key);
    await until(() => vi.getTimerCount() === 1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(0);
    expect((await reply).status).toBe(200);
    expect(existsSync(database)).toBe(true);

    process.emit('SIGTERM');
    await until(() => isClosed(url));
  });

  const isClosed = (url: string) =>
    send('GET', `${url}/estado`).then(
      () => false,
      () => true,
    );

  test.each(['SIGINT', 'SIGTERM'] as const)('%s lo cierra', async (signal) => {
    const url = await start();
    expect(await isClosed(url)).toBe(false);
    process.emit(signal);
    await until(() => isClosed(url));
  });

  test.each([
    ['una escala negativa', '--time-scale=-1'],
    ['una semilla que no es número', '--seed=uno'],
    ['un puerto en blanco', '--port= '],
  ])('con %s explica el problema y marca el error', async (_, option) => {
    const { errors } = await execute(option);
    expect(process.exitCode).toBe(1);
    expect(errors).toContain('debe ser un número');
  });
});
