import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const api = process.env.URGENCIA_API ?? 'http://127.0.0.1:8080';

// La licencia MIT pide que su aviso acompañe a cada copia.
const LICENSES = 'licencias.md';

/** Vite lists the bundled packages only; the font is a file of ours and its license must travel too. */
function fontLicense(): Plugin {
  return {
    name: 'font-license',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const file = bundle[LICENSES];
        if (file?.type !== 'asset') this.error(`Missing ${LICENSES}`);
        const text = readFileSync(
          new URL('web/src/styles/fonts/OFL.txt', import.meta.url),
          'utf8',
        ).trim();
        file.source = `${file.source}\n## Montserrat (OFL-1.1)\n\n${text}\n`;
      },
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [react(), fontLicense()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    sourcemap: false,
    license: { fileName: LICENSES },
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': api } },
});
