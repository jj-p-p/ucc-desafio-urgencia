import { expect, test } from 'vitest';
import type { Board } from '../../src/contract.ts';
import { type Health, healthOf, isEnded, runsAlone } from '../../web/src/lib/health.ts';
import { board } from './sample.ts';

const NOW = 1_000_000;
const { reloj, turno } = board();

const running = (clock: Partial<Board['reloj']> = {}, turn: Partial<Board['turno']> = {}) =>
  board({
    reloj: { ...reloj, estado: 'en_marcha', velocidad: 'real', ...clock },
    turno: { ...turno, ...turn },
  });

const of = (shown: Board, silence = 0, still = 0) =>
  healthOf(shown, { at: NOW - silence, hourSince: NOW - still }, NOW);

test.each<[string, Board, number, number, Health]>([
  ['running and recent', running(), 19_999, 89_999, 'al_dia'],
  ['silent for 20 seconds', running(), 20_000, 0, 'sin_datos'],
  ['the hour still for 90 seconds in real time', running(), 0, 90_000, 'no_avanza'],
  ['paused', running({ estado: 'en_pausa' }), 0, 0, 'en_pausa'],
  [
    'paused by the end of the day',
    running({ estado: 'en_pausa', aviso: 'fin_de_jornada' }),
    0,
    0,
    'fin_de_jornada',
  ],
  ['at its end', running({ hora: reloj.fin }), 0, 0, 'terminado'],
])('%s', (_, shown, silence, still, expected) => {
  expect(of(shown, silence, still)).toBe(expected);
});

test('with two at once, the first in the order wins', () => {
  const ended = running({ hora: reloj.fin, estado: 'en_pausa' });
  expect(of(ended, 20_000)).toBe('sin_datos');
  expect(of(ended)).toBe('terminado');
});

test('playing by minutes, a still hour is not a failure', () => {
  expect(of(running({ velocidad: 1 }), 0, 200_000)).toBe('al_dia');
});

test('a live turn never ends', () => {
  expect(isEnded(running({ hora: reloj.fin }, { datos: 'en_vivo' }))).toBe(false);
  expect(isEnded(running({ hora: reloj.fin }))).toBe(true);
  expect(runsAlone(running({}, { datos: 'en_vivo' }))).toBe(true);
  expect(runsAlone(running())).toBe(false);
});
