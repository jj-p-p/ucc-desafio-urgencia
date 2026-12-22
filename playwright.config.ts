import { defineConfig, devices } from '@playwright/test';

const port = 8099;

export default defineConfig({
  testDir: 'test/e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'es-CL',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'] } },
    { name: 'movil', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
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
      URGENCIA_BED_TIME_SCALE: '0.1',
    },
  },
});
