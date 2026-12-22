import { readConfig } from './config.ts';
import { startService } from './service.ts';

/** Sin relanzar: en Windows, Node 24.14 puede abortar al salir por una excepción sin capturar. */
function report(error: unknown): void {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}

try {
  const service = await startService(readConfig(process.env));
  process.stdout.write(`Urgencia en ${service.url}\n`);
  const stop = () => void service.close().catch(report);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  report(error);
}
