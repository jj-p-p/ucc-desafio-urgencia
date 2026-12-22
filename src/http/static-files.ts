import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

export interface StaticFile {
  readonly contentType: string;
  readonly cacheControl: string;
  readonly content: Buffer;
  readonly compressed: Buffer;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
};

/** Como los nombra Vite: `/assets/index-BYfuvps6.js`. Otro contenido tendría otro nombre. */
const FINGERPRINTED = /^\/assets\/.+-[\w-]{8}\.\w+$/;

/**
 * Lee y comprime una sola vez la web construida, por dirección. Como solo se entrega lo que está en
 * este mapa, ninguna dirección puede salir de la carpeta. Sin carpeta, el mapa queda vacío.
 */
export function loadStaticFiles(directory: string): ReadonlyMap<string, StaticFile> {
  const files = new Map<string, StaticFile>();
  if (!existsSync(directory)) return files;

  for (const path of listFiles(directory)) {
    const url = `/${relative(directory, path).split(sep).join('/')}`;
    const content = readFileSync(path);
    files.set(url, {
      contentType: CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
      // `no-transform`: un intermediario no puede agregar nada a la página.
      cacheControl: FINGERPRINTED.test(url)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, no-transform',
      content,
      compressed: gzipSync(content, { level: 9 }),
    });
  }

  const index = files.get('/index.html');
  if (index) files.set('/', index);
  return files;
}

/** Sin seguir enlaces simbólicos, que `readdirSync` recursivo sí sigue y pueden apuntar fuera. */
function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listFiles(path);
    return entry.isFile() ? [path] : [];
  });
}

export function sendFile(
  request: IncomingMessage,
  response: ServerResponse,
  file: StaticFile,
): void {
  const compress = acceptsGzip(request.headers['accept-encoding']);
  const content = compress ? file.compressed : file.content;
  response.setHeader('content-type', file.contentType);
  response.setHeader('cache-control', file.cacheControl);
  response.setHeader('vary', 'accept-encoding');
  if (compress) response.setHeader('content-encoding', 'gzip');
  // Con HEAD, Node omite el contenido y no calcula su largo.
  response.setHeader('content-length', content.length);
  response.end(content);
}

function acceptsGzip(header: string | string[] | undefined): boolean {
  return String(header ?? '')
    .split(',')
    .some((option) => /^\s*gzip\s*(;\s*q=(?!0(\.0*)?\s*$).*)?$/i.test(option));
}
