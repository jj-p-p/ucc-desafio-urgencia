import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test, vi } from 'vitest';
import { readConfig } from '../../src/config.ts';
import type { Board } from '../../src/contract.ts';
import { startService } from '../../src/service.ts';
import { finish, get, open, sendJson, temporaryDirectory, until } from './support.ts';

const main = fileURLToPath(new URL('../../src/main.ts', import.meta.url));

/** Archivos en una carpeta temporal: al borrarla, Windows delata lo que haya quedado abierto. */
function onDisk(directory: string) {
  return {
    URGENCIA_PORT: '0',
    URGENCIA_DB: join(directory, 'diario', 'urgencia.sqlite'),
    URGENCIA_SIMULATOR_DB: join(directory, 'camas.sqlite'),
  };
}

function run(variables: Record<string, string>) {
  // Windows no entrega señales a otro proceso: la prueba las pide por la entrada estándar.
  const signals =
    "process.stdin.on('data', (name) => process.emit(String(name))); process.stdin.unref();" +
    "process.on('aviso', () => process.emitWarning('Otra función', 'ExperimentalWarning'));";
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${signals}`, main], {
    env: { ...process.env, URGENCIA_DB: ':memory:', URGENCIA_PORT: '0', ...variables },
  });
  onTestFinished(() => void child.kill());
  const output = { text: '', errors: '' };
  child.stdout.on('data', (chunk) => {
    output.text += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output.errors += chunk;
  });
  return { child, output };
}

test('parte completo, responde y al cerrar suelta el puerto y los archivos', async () => {
  const directory = temporaryDirectory();
  const service = await startService(readConfig(onDisk(directory)));
  expect(await get(service.url, '/api/salud')).toMatchObject({
    status: 200,
    json: { estado: 'ok', turnos_activos: 0 },
  });
  await Promise.all([service.close(), service.close()]);

  await expect(get(service.url, '/api/salud')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  // Con el archivo cerrado, SQLite ya integró y borró sus auxiliares.
  expect(existsSync(join(directory, 'diario', 'urgencia.sqlite-wal'))).toBe(false);
  expect(existsSync(join(directory, 'camas.sqlite-wal'))).toBe(false);
});

test('si el puerto está ocupado, lanza y cierra lo que alcanzó a abrir', async () => {
  const directory = temporaryDirectory();
  const busy = createServer().listen(0, '127.0.0.1');
  onTestFinished(() => void busy.close());
  await once(busy, 'listening');
  const { port } = busy.address() as { port: number };
  const config = readConfig({ ...onDisk(directory), URGENCIA_PORT: String(port) });
  await expect(startService(config)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  expect(existsSync(join(directory, 'diario', 'urgencia.sqlite-wal'))).toBe(false);
  expect(existsSync(join(directory, 'camas.sqlite-wal'))).toBe(false);
});

const ARRIVAL = {
  event_id: 'EV-1',
  paciente_id: 'P-1',
  tipo: 'llegada',
  fecha_hora: '2026-12-16T06:00',
};

test('una falla interna deja una línea JSON en la salida de errores, sin el acceso al turno', async () => {
  const directory = temporaryDirectory();
  const config = readConfig(onDisk(directory));
  const service = await startService(config);
  onTestFinished(() => service.close());
  const request = { datos: 'vacio', inicio: ARRIVAL.fecha_hora };
  const created = await sendJson(service.url, 'POST', '/api/turnos', request);
  const { turno_id } = (created.json as Board).turno;
  const direct = new DatabaseSync(config.database);
  direct.exec(`CREATE TRIGGER broken BEFORE INSERT ON receipts
    BEGIN SELECT RAISE(ABORT, 'falla a propósito'); END`);
  direct.close();

  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const reply = await sendJson(service.url, 'POST', `/api/turnos/${turno_id}/eventos`, ARRIVAL);
  expect(reply.status).toBe(500);
  const lines = errors.mock.calls.map(([line]) => String(line));
  expect(lines).toEqual([expect.stringMatching(/^\{.+\}\n$/)]);
  const entry = JSON.parse(lines[0] ?? '');
  expect(entry).toMatchObject({
    mensaje: expect.any(String),
    ruta: '/api/turnos/:turno/eventos',
    error: expect.stringContaining('falla a propósito'),
  });
  expect(Date.parse(entry.hora)).not.toBeNaN();
  expect(lines[0]).not.toContain(turno_id);
});

test.each([
  ['{"event_id":"EV-1"}', /paciente_id.*; .*fecha_hora/],
  ['{mal', 'debe ser un objeto'],
])('una jornada con la línea %s dice cuál es y por qué', async (line, reason) => {
  const eventsFile = join(temporaryDirectory(), 'eventos.jsonl');
  const valid =
    '{"event_id":"EV-1","paciente_id":"P-1","tipo":"llegada","fecha_hora":"2026-12-16T06:00"}';
  // Con los saltos de línea de Windows, una línea en blanco trae un carácter.
  writeFileSync(eventsFile, `${valid}\r\n\r\n${line}\r\n`);
  const config = readConfig({ URGENCIA_DB: ':memory:', URGENCIA_EVENTS_FILE: eventsFile });
  const failure = startService(config);
  await expect(failure).rejects.toThrow('línea 3');
  await expect(failure).rejects.toThrow(reason);
});

test.each(['SIGTERM', 'SIGINT'])(
  'con %s cierra ordenadamente y termina sin error',
  async (signal) => {
    const { child, output } = run({});
    await once(child.stdout, 'data');
    const url = /http:\S+/.exec(output.text)?.[0] ?? '';
    expect((await get(url, '/api/salud')).status).toBe(200);

    child.stdin.write(signal);
    expect(await once(child, 'close')).toEqual([0, null]);
  },
);

test('calla el aviso de SQLite y deja pasar los demás', async () => {
  const { child, output } = run({});
  await once(child.stdout, 'data');
  child.stdin.write('aviso');
  await until(() => output.errors.includes('ExperimentalWarning: Otra función'));
  expect(output.errors).not.toContain('SQLite');
});

test('un segundo servicio sobre el mismo diario no parte ni altera lo que está en curso', async () => {
  const files = onDisk(temporaryDirectory());
  // Con demoras diez veces mayores, la solicitud sigue en curso durante toda la prueba.
  const service = await startService(readConfig({ ...files, URGENCIA_BED_TIME_SCALE: '10' }));
  onTestFinished(() => service.close());
  const created = await sendJson(service.url, 'POST', '/api/turnos', {
    datos: 'vacio',
    inicio: '2026-12-16T06:00',
  });
  const turn = `/api/turnos/${(created.json as Board).turno.turno_id}`;
  const event = { paciente_id: 'P-1', fecha_hora: '2026-12-16T06:00' };
  await sendJson(service.url, 'POST', `${turn}/eventos`, {
    ...event,
    event_id: 'EV-1',
    tipo: 'llegada',
  });
  await sendJson(service.url, 'POST', `${turn}/eventos`, {
    ...event,
    event_id: 'EV-2',
    tipo: 'triage',
    categoria: 2,
  });
  await finish(open(service.url, 'POST', `${turn}/pacientes/P-1/asignacion`));
  const before = (await get(service.url, `${turn}/bitacora`)).json;

  await expect(startService(readConfig(files))).rejects.toThrow('otro servicio ya lo está usando');
  expect((await get(service.url, `${turn}/bitacora`)).json).toEqual(before);
});

test.each([
  ['URGENCIA_DB', 'el diario'],
  ['URGENCIA_SIMULATOR_DB', 'el sistema de camas simulado'],
  ['URGENCIA_EVENTS_FILE', 'la jornada de ejemplo'],
])('si %s no se puede leer, dice qué es y dónde está', async (variable, what) => {
  const directory = temporaryDirectory();
  const damaged = join(directory, 'dañado');
  writeFileSync(damaged, 'esto no sirve');
  const config = readConfig({ ...onDisk(directory), [variable]: damaged });
  await expect(startService(config)).rejects.toThrow(`No se pudo abrir ${what} (${damaged}): `);
});

test.each([
  ['un puerto que no sirve', { URGENCIA_PORT: 'abc' }, 'URGENCIA_PORT'],
  ['una jornada que no existe', { URGENCIA_EVENTS_FILE: 'nada.jsonl' }, 'nada.jsonl'],
])('con %s explica el problema y termina con error', async (_, variables, message) => {
  const { child, output } = run(variables);
  const [code] = await once(child, 'close');
  expect(code).toBe(1);
  expect(output.errors).toContain(message);
  expect(output.errors).not.toContain('    at ');
});
