import { connect } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { errorOf, finish, get, open, runHttp, sendJson, TURN, until } from './support.ts';

const events = `/api/turnos/${TURN}/eventos`;
const batch = `${events}/lote`;
const JSON_TYPE = 'application/json';
const LINES_TYPE = 'application/x-ndjson';

function post(url: string, path: string, contentType: string, body: string | Buffer) {
  return finish(open(url, 'POST', path, { 'content-type': contentType }), body);
}

test.each([
  [events, LINES_TYPE],
  [events, 'text/plain'],
  [events, ''],
  [batch, JSON_TYPE],
  ['/api/turnos', 'application/x-www-form-urlencoded'],
])('%s no acepta el tipo «%s»', async (path, contentType) => {
  const { url, application } = await runHttp();
  const reply = await post(url, path, contentType, '{}');
  expect(reply.status).toBe(415);
  expect(reply.json).toEqual(errorOf('tipo_de_contenido', path === batch ? LINES_TYPE : JSON_TYPE));
  expect(application.calls).toEqual([]);
});

test('sin tipo de contenido responde 415', async () => {
  const { url } = await runHttp();
  expect((await finish(open(url, 'POST', events), '{}')).status).toBe(415);
});

test('acepta el tipo con parámetros, espacios y en mayúsculas', async () => {
  const { url } = await runHttp();
  const reply = await post(url, events, 'Application/JSON ; charset=utf-8', '{}');
  expect(reply.status).toBe(201);
});

test.each(['', '{', "{'a':1}", 'hola'])('el cuerpo «%s» no es JSON', async (body) => {
  const { url, application } = await runHttp();
  const reply = await post(url, events, JSON_TYPE, body);
  expect(reply.status).toBe(400);
  expect(reply.json).toEqual(errorOf('solicitud_invalida'));
  expect(application.calls).toEqual([]);
});

test.each([
  [events, JSON_TYPE, 16_384, '16 KiB'],
  [batch, LINES_TYPE, 524_288, 'No se cargó el archivo: es demasiado grande. Divídelo en partes.'],
])('%s admite justo su tope y ni un byte más', async (path, contentType, max, shown) => {
  const { url, application } = await runHttp();
  // Cada tilde ocupa dos bytes: el tope no se cuenta en letras.
  const text = `"${'á'.repeat((max - 2) / 2)}"`;
  expect((await post(url, path, contentType, text)).status).toBeLessThan(300);
  expect(application.calls).toHaveLength(1);

  const tooLarge = await post(url, path, contentType, `${text} `);
  expect(tooLarge.status).toBe(413);
  expect(tooLarge.json).toEqual(errorOf('cuerpo_demasiado_grande', shown));
  expect(application.calls).toHaveLength(1);
});

test('quien envía de más recibe la respuesta sin esperar a terminar, y la conexión sigue útil', async () => {
  const { url } = await runHttp();
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  onTestFinished(() => void socket.destroy());
  let received = '';
  socket.setEncoding('utf8').on('data', (chunk) => {
    received += chunk;
  });
  const total = 200_000;
  socket.write(
    `POST ${events} HTTP/1.1\r\nHost: x\r\nContent-Type: ${JSON_TYPE}\r\nContent-Length: ${total}\r\n\r\n`,
  );
  socket.write('x'.repeat(20_000));
  await until(() => received.includes('cuerpo_demasiado_grande'));
  expect(received).toMatch(/^HTTP\/1\.1 413 /);

  received = '';
  socket.write('x'.repeat(total - 20_000));
  socket.write('GET /api/salud HTTP/1.1\r\nHost: x\r\n\r\n');
  await until(() => received.includes('turnos_activos'));
  expect(received).toMatch(/^HTTP\/1\.1 200 /);
});

test('la marca inicial de un archivo de Windows no arruina la primera línea', async () => {
  const { url, application } = await runHttp();
  const withMark = (text: string) =>
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
  await post(url, batch, LINES_TYPE, withMark('{"a":1}\n'));
  await post(url, events, JSON_TYPE, withMark('{"a":1}'));
  expect(application.calls).toEqual([
    ['receiveBatch', TURN, '{"a":1}\n'],
    ['receive', TURN, { a: 1 }],
  ]);
});

test('una letra partida entre dos envíos llega completa', async () => {
  const { url, application } = await runHttp();
  const bytes = Buffer.from('"ñandú"');
  const outgoing = open(url, 'POST', events, { 'content-type': JSON_TYPE });
  outgoing.write(bytes.subarray(0, 2));
  // Otra solicitud completa asegura que el servidor ya recibió la primera parte.
  await get(url, '/api/salud');
  await finish(outgoing, bytes.subarray(2));
  expect(application.calls).toEqual([['receive', TURN, 'ñandú']]);
});

test('si el cliente corta a mitad del cuerpo, no se procesa ni se registra como falla', async () => {
  const { url, application, logged } = await runHttp();
  const outgoing = open(url, 'POST', events, { 'content-type': JSON_TYPE, 'content-length': '50' });
  outgoing.on('error', () => {});
  outgoing.write('{"event_id":');
  await get(url, '/api/salud');
  outgoing.destroy();
  await until(() => outgoing.closed);
  expect((await sendJson(url, 'POST', events, { a: 1 })).status).toBe(201);
  expect(application.calls).toEqual([['receive', TURN, { a: 1 }]]);
  expect(logged).toEqual([]);
});
