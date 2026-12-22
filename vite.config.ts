import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.URGENCIA_API ?? 'http://127.0.0.1:8080';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    sourcemap: false,
    // La licencia MIT pide que su aviso acompañe a cada copia.
    license: { fileName: 'licencias.md' },
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': api } },
});
