import {
  CLOCK_SPEEDS,
  type ClockSpeed,
  type CreateTurnRequest,
  type SimulatorCommand,
} from '../contract.ts';
import { parser } from '../domain/parse.ts';
import { eventWindow } from '../domain/rules.ts';
import type { ClinicalEvent, Minute, Parsed } from '../domain/types.ts';
import { ApplicationError } from './errors.ts';

/** Lectura de las entradas externas. Todo lo que no calza se rechaza con lo que hay que corregir. */

export interface NewTurn {
  readonly source: CreateTurnRequest['datos'];
  readonly startsAt: Minute;
  /** Null si la elige el servidor. */
  readonly seed: number | null;
}

export type ParsedClockCommand =
  | { readonly action: 'play'; readonly speed: ClockSpeed }
  | { readonly action: 'pause' }
  | { readonly action: 'advance'; readonly until: Minute };

export function invalid(...details: string[]): ApplicationError {
  return new ApplicationError('solicitud_invalida', 'La solicitud no es válida.', details);
}

function unwrap<T>(parsed: Parsed<T>, field?: string): T {
  if (parsed.ok) return parsed.value;
  throw invalid(...parsed.issues.map((issue) => (field ? `${field}: ${issue}` : issue)));
}

export function fieldsOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('el cuerpo debe ser un objeto');
  }
  return value as Record<string, unknown>;
}

export function readEvent(value: unknown): ClinicalEvent {
  return unwrap(parser.parseEvent(value));
}

export function readTime(value: unknown, field: string): Minute {
  return unwrap(parser.parseTime(value), field);
}

export function readNewTurn(value: unknown, script: readonly ClinicalEvent[]): NewTurn {
  const { datos, inicio, semilla } = fieldsOf(value);
  if (semilla !== undefined && !Number.isFinite(semilla)) {
    throw invalid('semilla: debe ser un número');
  }
  const seed = semilla === undefined ? null : Number(semilla);

  if (datos === 'oficial') {
    if (inicio !== undefined) throw invalid('inicio: no se indica con la jornada de ejemplo');
    const first = script[0];
    if (!first) throw invalid('datos: no hay una jornada de ejemplo cargada');
    return { source: datos, startsAt: first.at, seed };
  }
  if (datos !== 'vacio' && datos !== 'en_vivo') {
    throw invalid('datos: debe ser oficial, vacio o en_vivo');
  }
  const startsAt = readTime(inicio, 'inicio');
  const { from, to } = eventWindow(startsAt);
  // En los extremos del calendario, el turno tendría horas que no se pueden escribir.
  if (![from, to].every((at) => parser.parseTime(parser.formatTime(at)).ok)) {
    throw invalid('inicio: fuera de rango');
  }
  return { source: datos, startsAt, seed };
}

export function readClockCommand(value: unknown): ParsedClockCommand {
  const { accion, velocidad, hasta } = fieldsOf(value);
  switch (accion) {
    case 'reproducir': {
      const speed = CLOCK_SPEEDS.find((known) => known === velocidad);
      if (speed === undefined) throw invalid('velocidad: debe ser "real", 1, 5 o 15');
      return { action: 'play', speed };
    }
    case 'pausar':
      return { action: 'pause' };
    case 'avanzar':
      return { action: 'advance', until: readTime(hasta, 'hasta') };
    default:
      throw invalid('accion: debe ser reproducir, pausar o avanzar');
  }
}

export function readSimulatorCommand(value: unknown): SimulatorCommand {
  const { caido } = fieldsOf(value);
  if (typeof caido !== 'boolean') throw invalid('caido: debe ser verdadero o falso');
  return { caido };
}
