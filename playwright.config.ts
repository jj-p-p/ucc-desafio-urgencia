import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.URGENCIA_E2E_PORT ?? 8099);
const bedPort = port + 1;
// En local usa el Chrome instalado; la integración continua instala el Chromium de Playwright.
const channel = process.env.CI ? undefined : 'chrome';

export default defineConfig({
  testDir: 'test/e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'es-CL',
    trace: 'retain-on-failure',
    actionTimeout: 5_000,
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], channel } },
    { name: 'movil', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: [
    {
      command: `node src/simulator/main.ts --port=${bedPort} --time-scale=0.1`,
      url: `http://127.0.0.1:${bedPort}/estado`,
      reuseExistingServer: false,
    },
    {
      // Requiere «pnpm build» previo. URGENCIA_* se define en src/config.ts.
      command: 'node src/main.ts',
      url: `http://127.0.0.1:${port}/api/salud`,
      reuseExistingServer: false,
      // Cada prueba envía su propio X-Forwarded-For: así los topes por origen siguen activos y no
      // se agotan entre pruebas.
      env: {
        URGENCIA_TRUST_PROXY: '1',
        URGENCIA_PORT: String(port),
        URGENCIA_DB: ':memory:',
        URGENCIA_BED_URL: `http://127.0.0.1:${bedPort}`,
        URGENCIA_BED_TIME_SCALE: '0.1',
      },
    },
  ],
});
