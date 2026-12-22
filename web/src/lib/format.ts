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

const dayMonth = (value: LocalDateTime) => `${value.slice(8, 10)}-${value.slice(5, 7)}`;

/** «08:05», or «23:59 del 16-12» when it is not the day of `now`. */
export function hourLabel(value: LocalDateTime, now: LocalDateTime): string {
  if (value.slice(0, 10) === now.slice(0, 10)) return clockTime(value);
  return dayHourLabel(value);
}

/** Always with its date: twelve hours later may be another day. */
export function dayHourLabel(value: LocalDateTime): string {
  return `${clockTime(value)} del ${dayMonth(value)}`;
}

/** Minutes up to 119, hours from 120: «39 min», «2 h», «10 h 50 min». */
export function durationLabel(minutes: number): string {
  if (minutes < 120) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = `${Math.floor(minutes / 60)} h`;
  return rest === 0 ? hours : `${hours} ${rest} min`;
}

export function addMinutes(value: LocalDateTime, minutes: number): LocalDateTime {
  return new Date(Date.parse(`${value}Z`) + minutes * 60_000).toISOString().slice(0, 16);
}

export function minutesBetween(from: LocalDateTime, to: LocalDateTime): number {
  return (Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000;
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
