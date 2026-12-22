/**
 * El servicio en su propio proceso, para medirlo sin mezclarlo con quien envía las solicitudes.
 * Lo inicia `measure.ts`, que recibe la dirección y puede pedir el atraso del ciclo de eventos.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { startSystems } from '../support/systems.ts';

export interface LoopDelay {
  readonly p50: number;
  readonly p99: number;
  readonly max: number;
}

const [database = '', simulatorDatabase = '', eventsFile = ''] = process.argv.slice(2);
const RESOLUTION_MS = 5;
const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
const milliseconds = (nanoseconds: number) => Math.max(0, nanoseconds / 1e6 - RESOLUTION_MS);

const service = await startSystems({
  database,
  simulatorDatabase,
  eventsFile,
  bedTimeScale: 0.1,
  host: '127.0.0.1',
  port: 0,
  trustProxy: true,
});
delay.enable();

process.on('message', async (message) => {
  if (message === 'reset') delay.reset();
  if (message === 'read') {
    const loop: LoopDelay = {
      p50: milliseconds(delay.percentile(50)),
      p99: milliseconds(delay.percentile(99)),
      max: milliseconds(delay.max),
    };
    process.send?.(loop);
  }
  if (message === 'close') {
    await service.close();
    process.disconnect?.();
  }
});
process.send?.(service.url);
