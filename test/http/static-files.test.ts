import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { loadStaticFiles } from '../../src/http/static-files.ts';
import { errorOf, finish, get, open, runHttp, temporaryDirectory } from './support.ts';

const HTML = '<!doctype html><title>Urgencia</title>'.repeat(20);

function buildWeb(): string {
  const web = join(temporaryDirectory(), 'web');
  mkdirSync(join(web, 'assets'), { recursive: true });
  writeFileSync(join(web, '..', 'secreto.txt'), 'secreto');
  writeFileSync(join(web, 'index.html'), HTML);
  writeFileSync(join(web, 'favicon.svg'), '<svg/>');
  writeFileSync(join(web, 'datos.bin'), Buffer.from([0, 255]));
  writeFileSync(join(web, 'assets', 'index-BYf_-ps6.js'), 'let a = 1;');
  writeFileSync(join(web, 'assets', 'index-D_unJoKN.css'), 'a{}');
  writeFileSync(join(web, 'assets', 'logo.svg'), '<svg/>');
  writeFileSync(join(web, 'assets', 'letra-Ab12_-9z.woff2'), Buffer.from([0, 1]));
  return web;
}

const LONG = 'public, max-age=31536000, immutable';
// Sin permiso para que un intermediario agregue nada.
const PAGE = 'no-cache, no-transform';

test.each([
  ['/', 'text/html; charset=utf-8', PAGE],
  ['/index.html', 'text/html; charset=utf-8', PAGE],
  ['/?turno=1', 'text/html; charset=utf-8', PAGE],
  ['/favicon.svg', 'image/svg+xml', PAGE],
  ['/datos.bin', 'application/octet-stream', PAGE],
  ['/assets/index-BYf_-ps6.js', 'text/javascript; charset=utf-8', LONG],
  ['/assets/index-D_unJoKN.css', 'text/css; charset=utf-8', LONG],
  ['/assets/logo.svg', 'image/svg+xml', PAGE],
  ['/assets/letra-Ab12_-9z.woff2', 'font/woff2', LONG],
])('entrega %s con su tipo y su caché', async (path, contentType, cacheControl) => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  const reply = await get(url, path);
  expect(reply.status).toBe(200);
  expect(reply.headers).toMatchObject({
    'content-type': contentType,
    'cache-control': cacheControl,
    vary: 'accept-encoding',
  });
  expect(reply.headers['content-encoding']).toBeUndefined();
});

test.each([
  ['gzip, deflate, br', true],
  ['br;q=1.0, GZIP;q=0.5', true],
  ['gzip;q=1', true],
  ['gzip; q=0.5', true],
  ['gzip;q=0', false],
  ['gzip; q=0.000, br', false],
  ['br', false],
  ['x-gzip', false],
  ['gzipped', false],
])('con «Accept-Encoding: %s», comprimido: %s', async (accepted, compressed) => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  const reply = await get(url, '/', { 'accept-encoding': accepted });
  expect(reply.headers['content-encoding']).toBe(compressed ? 'gzip' : undefined);
  expect((compressed ? gunzipSync(reply.bytes) : reply.bytes).toString()).toBe(HTML);
  expect(reply.bytes.length < HTML.length).toBe(compressed);
});

test('lee y comprime una sola vez: responde aunque la carpeta ya no esté', async () => {
  const web = buildWeb();
  const { url } = await runHttp({ files: loadStaticFiles(web) });
  rmSync(web, { recursive: true });
  expect((await get(url, '/')).bytes.toString()).toBe(HTML);
});

test('HEAD responde las mismas cabeceras sin contenido', async () => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  const reply = await finish(open(url, 'HEAD', '/'));
  expect(reply.status).toBe(200);
  expect(reply.headers['content-length']).toBe(String(HTML.length));
  expect(reply.bytes).toHaveLength(0);
});

test('otro método responde 405', async () => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  const reply = await finish(open(url, 'POST', '/index.html'));
  expect(reply.status).toBe(405);
  expect(reply.headers.allow).toBe('GET, HEAD');
  expect(reply.json).toEqual(errorOf('metodo_no_permitido', 'GET o HEAD'));
});

test.each(['/cola', '/boxes', '/historial/avisos'])('%s entrega la página', async (path) => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  const reply = await get(url, path);
  expect(reply.status).toBe(200);
  expect(reply.headers).toMatchObject({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': PAGE,
  });
});

test.each(['/api/nada', '/assets/index-viejo123.js'])('%s no es una página', async (path) => {
  const { url } = await runHttp({ files: loadStaticFiles(buildWeb()) });
  expect((await get(url, path)).status).toBe(404);
});

test.each([
  '/../secreto.txt',
  '/%2e%2e/secreto.txt',
  '/..%2fsecreto.txt',
  '/..%5csecreto.txt',
  '/%252e%252e/secreto.txt',
  '/assets/../../secreto.txt',
  '//secreto.txt',
  '/assets',
  '/assets/',
  '/index.html/',
  '/enlace/secreto.txt',
])('%s no entrega nada', async (path) => {
  const web = buildWeb();
  // En Windows, «junction» no exige permisos especiales; en otros sistemas se ignora.
  symlinkSync(join(web, '..'), join(web, 'enlace'), 'junction');
  const { url } = await runHttp({ files: loadStaticFiles(web) });
  expect((await get(url, path)).status).toBe(404);
});

test('sin la web construida, el API funciona y la portada no existe', async () => {
  const { url } = await runHttp({ files: loadStaticFiles(join(temporaryDirectory(), 'nada')) });
  expect((await get(url, '/')).status).toBe(404);
  expect((await get(url, '/api/salud')).status).toBe(200);
});
