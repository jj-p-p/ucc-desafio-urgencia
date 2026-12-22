import type { Category, ClinicalEvent, Minute, Parsed, Parser } from './types.ts';

/** Con al menos una letra o número: `.` y `..` cambiarían de ruta dentro de una URL. */
const IDENTIFIER = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,64}$/;
const MS_PER_MINUTE = 60_000;

/** La parte de un evento que depende de su tipo. */
type Detail =
  | { readonly kind: 'arrival' | 'discharge' | 'hospitalization' }
  | { readonly kind: 'triage'; readonly category: Category }
  | { readonly kind: 'care_start'; readonly box: string };

function parseTime(value: unknown): Parsed<Minute> {
  if (typeof value === 'string') {
    const at = Date.parse(`${value}Z`) / MS_PER_MINUTE;
    // `Date` admite otros formatos y corre el 30 de febrero al 2 de marzo. Solo vale lo que vuelve
    // a escribirse igual.
    if (!Number.isNaN(at) && formatTime(at) === value) return { ok: true, value: at };
  }
  return { ok: false, issues: ['debe ser una fecha y hora que exista, como 2026-12-16T11:05'] };
}

function formatTime(at: Minute): string {
  return new Date(at * MS_PER_MINUTE).toISOString().slice(0, 16);
}

function parseEvent(value: unknown): Parsed<ClinicalEvent> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, issues: ['el evento debe ser un objeto'] };
  }
  const { event_id, paciente_id, tipo, fecha_hora, categoria, box } = value as Record<
    string,
    unknown
  >;
  const id = parseIdentifier('event_id', event_id);
  const patientId = parseIdentifier('paciente_id', paciente_id);
  const detail = parseDetail(tipo, categoria, box);
  const at = parseTime(fecha_hora);

  if (id.ok && patientId.ok && detail.ok && at.ok) {
    return {
      ok: true,
      value: { id: id.value, patientId: patientId.value, at: at.value, ...detail.value },
    };
  }
  return {
    ok: false,
    issues: [
      ...issuesOf(id),
      ...issuesOf(patientId),
      ...issuesOf(detail),
      ...issuesOf(at).map((issue) => `fecha_hora: ${issue}`),
    ],
  };
}

function parseDetail(tipo: unknown, categoria: unknown, box: unknown): Parsed<Detail> {
  switch (tipo) {
    case 'llegada':
      return { ok: true, value: { kind: 'arrival' } };
    case 'triage':
      return isCategory(categoria)
        ? { ok: true, value: { kind: 'triage', category: categoria } }
        : { ok: false, issues: ['categoria: debe ser un número entero de 1 a 5'] };
    case 'inicio_atencion': {
      const parsed = parseIdentifier('box', box);
      return parsed.ok ? { ok: true, value: { kind: 'care_start', box: parsed.value } } : parsed;
    }
    case 'alta':
      return { ok: true, value: { kind: 'discharge' } };
    case 'hospitalizacion':
      return { ok: true, value: { kind: 'hospitalization' } };
    default:
      return {
        ok: false,
        issues: ['tipo: debe ser llegada, triage, inicio_atencion, alta u hospitalizacion'],
      };
  }
}

function parseIdentifier(field: string, value: unknown): Parsed<string> {
  if (typeof value === 'string' && IDENTIFIER.test(value)) return { ok: true, value };
  return {
    ok: false,
    issues: [
      `${field}: debe tener de 1 a 64 letras sin tilde, números, puntos, guiones o guiones bajos, con al menos una letra o número`,
    ],
  };
}

function isCategory(value: unknown): value is Category {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function issuesOf(parsed: Parsed<unknown>): readonly string[] {
  return parsed.ok ? [] : parsed.issues;
}

export const parser: Parser = { parseTime, formatTime, parseEvent };
