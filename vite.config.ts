import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.URGENCIA_API ?? 'http://127.0.0.1:8080';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true, sourcemap: false },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': api } },
});
