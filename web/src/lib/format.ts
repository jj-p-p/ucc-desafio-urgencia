import type { LocalDateTime } from '../../../src/contract.ts';

// La hora clínica no tiene zona. Se lee como UTC solo para que el navegador no la mueva.
const longDate = new Intl.DateTimeFormat('es-CL', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

export function clockTime(value: LocalDateTime): string {
  return value.slice(11, 16);
}

export function dateLabel(value: LocalDateTime): string {
  return longDate.format(new Date(`${value}Z`)).replace(',', '');
}

/** Hora sola si es del mismo día que `now`; si no, antepone día y mes. */
export function timeLabel(value: LocalDateTime, now: LocalDateTime): string {
  if (value.slice(0, 10) === now.slice(0, 10)) return clockTime(value);
  const [, month, day] = value.slice(0, 10).split('-');
  return `${day}-${month} ${clockTime(value)}`;
}

/** Hora del equipo con el formato del contrato, para proponer el inicio de un turno. */
export function toLocalDateTime(date: Date): LocalDateTime {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `${day}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function ageLabel(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

export function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Separa el motivo del servidor, «escalada de C4 a C3: espera 245 min > 2 x 120 min», en etiqueta
 * y explicación. Si cambiara de forma, se muestra entero como explicación.
 */
export function escalationParts(reason: string | null): { label: string; detail: string | null } {
  const match = reason?.match(/^escalada (de C\d a C\d): (.+)$/);
  if (match) return { label: `Escalada ${match[1]}`, detail: match[2] ?? null };
  return { label: 'Escalada', detail: reason };
}
