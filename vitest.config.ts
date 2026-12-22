import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    exclude: ['test/e2e/**', 'node_modules/**'],
    environment: 'node',
    // Algunas pruebas usan HTTP y procesos reales: con el equipo ocupado, 5 segundos no alcanzan.
    testTimeout: 20_000,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'web/src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/types.ts',
        'src/contract.ts',
        'src/application/ports.ts',
        'src/**/main.ts',
        'web/src/main.tsx',
      ],
      reporter: ['text', 'json-summary'],
      thresholds: {
        'src/**': { lines: 90, branches: 85 },
        'src/domain/**': { lines: 100, branches: 95 },
        // Sin navegador: lo que solo ocurre al interactuar se comprueba en test/e2e.
        'web/src/**': { lines: 70, branches: 60 },
      },
    },
  },
});
