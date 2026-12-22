import { readConfig } from './config.ts';

/** Sin relanzar: en Windows, Node 24.14 puede abortar al salir por una excepción sin capturar. */
function report(error: unknown): void {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}

/**
 * Calla solo el aviso de que `node:sqlite` es experimental: el riesgo está aceptado con la versión
 * de Node fija (ADR-0005) y quien opera no puede hacer nada con él. La opción `--disable-warning`
 * de Node escondería también los de cualquier otra función experimental.
 */
function silenceSqliteWarning(): void {
  const emitWarning = process.emitWarning.bind(process) as (...details: unknown[]) => void;
  process.emitWarning = (...details: unknown[]) => {
    if (!String(details[0]).startsWith('SQLite is an experimental feature')) {
      emitWarning(...details);
    }
  };
}

try {
  const config = readConfig(process.env);
  silenceSqliteWarning();
  // Node da el aviso al cargar `node:sqlite`; con un import estático sería antes de esta línea.
  const { startService } = await import('./service.ts');
  const service = await startService(config);
  process.stdout.write(`Urgencia en ${service.url}\n`);
  const stop = () => void service.close().catch(report);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  report(error);
}
