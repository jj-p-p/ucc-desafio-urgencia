import { parseArgs } from 'node:util';
import { startSimulator } from './server.ts';
import type { SimulatorOptions } from './types.ts';

function readOptions(): SimulatorOptions {
  const { values } = parseArgs({
    options: {
      host: { type: 'string', default: '127.0.0.1' },
      port: { type: 'string', default: '8090' },
      seed: { type: 'string', default: '1' },
      'time-scale': { type: 'string', default: '1' },
      database: { type: 'string', default: ':memory:' },
    },
  });

  function nonNegative(name: 'port' | 'seed' | 'time-scale'): number {
    const text = values[name];
    const value = Number(text);
    if (text.trim() === '' || !Number.isFinite(value) || value < 0) {
      throw new Error(`--${name} debe ser un número desde 0.`);
    }
    return value;
  }

  return {
    host: values.host,
    port: nonNegative('port'),
    seed: nonNegative('seed'),
    timeScale: nonNegative('time-scale'),
    database: values.database,
  };
}

try {
  const simulator = await startSimulator(readOptions());
  process.stdout.write(`Sistema de camas simulado en ${simulator.url}\n`);
  const stop = () => void simulator.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  // Sin relanzar: en Windows, Node 24.14 puede abortar al salir por una excepción sin capturar.
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
