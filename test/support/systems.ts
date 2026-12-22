import type { ServiceConfig } from '../../src/config.ts';
import { type RunningService, startService } from '../../src/service.ts';
import { startSimulator } from '../../src/simulator/server.ts';

export type SystemsOptions = Omit<ServiceConfig, 'bedSystemUrl'> & {
  /** Archivo del sistema de camas, o `:memory:`. */
  readonly simulatorDatabase: string;
};

/** El tablero y el sistema de camas, cada uno en su puerto libre, como los dos contenedores. */
export async function startSystems({
  simulatorDatabase,
  ...config
}: SystemsOptions): Promise<RunningService> {
  await using starting = new AsyncDisposableStack();
  const simulator = await startSimulator({
    seed: 1,
    timeScale: config.bedTimeScale,
    database: simulatorDatabase,
    host: '127.0.0.1',
    port: 0,
  });
  starting.defer(() => simulator.close());
  const service = await startService({ ...config, bedSystemUrl: simulator.url });
  starting.defer(() => service.close());

  const running = starting.move();
  return { url: service.url, close: () => running.disposeAsync() };
}
