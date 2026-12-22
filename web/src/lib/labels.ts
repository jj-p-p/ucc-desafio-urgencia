import type {
  AttemptResult,
  ClockSpeed,
  EventReceipt,
  EventType,
  LogType,
  PatientStage,
} from '../../../src/contract.ts';

export const STAGE_LABEL: Readonly<Record<PatientStage, string>> = {
  esperando_triage: 'Esperando triage',
  en_cola: 'En la cola',
  en_atencion: 'En atención',
  alta: 'Salió con alta',
  hospitalizacion: 'Salió a hospitalización',
};

export const EVENT_LABEL: Readonly<Record<EventType, string>> = {
  llegada: 'Llegada',
  triage: 'Triage',
  inicio_atencion: 'Paso a box',
  alta: 'Alta',
  hospitalizacion: 'Hospitalización',
};

export const RESULT_LABEL: Readonly<Record<EventReceipt['resultado'], string>> = {
  aceptado: 'Aceptado',
  duplicado: 'Repetido',
  rechazado: 'Rechazado',
};

export const LOG_LABEL: Readonly<Record<LogType, string>> = {
  cambio_de_estado: 'Cambio de etapa',
  evento_rechazado: 'Evento rechazado',
  evento_en_conflicto: 'Datos distintos',
  tiempo_excedido: 'Tiempo excedido',
  escalamiento: 'Subió por espera',
  saturacion: 'Saturación',
  saturacion_sin_aviso: 'Saturación, sin aviso nuevo',
  asignacion: 'Solicitud de box',
  intento_de_asignacion: 'Intento de asignación',
  reloj: 'Reloj',
  simulador: 'Sistema de camas simulado',
  correccion: 'Corrección',
  anulacion: 'Anulación',
  llamado: 'Llamado',
  aclaracion: 'Aclaración',
};

export const ATTEMPT_LABEL: Readonly<Record<AttemptResult, string>> = {
  asignado: 'camas asignó un box',
  no_disponible: 'camas respondió con un error',
  tiempo_agotado: 'sin respuesta a tiempo',
  error_de_red: 'error de red',
  respuesta_invalida: 'respuesta inválida',
  rechazado: 'solicitud rechazada',
  interrumpido: 'interrumpido por un reinicio',
};

export function speedLabel(speed: ClockSpeed): string {
  if (speed === 'real') return 'Hora real';
  return speed < 1 ? `1 min cada ${1 / speed} s` : `${speed} min por segundo`;
}

/** What a field accepts, for when the browser refuses it. */
export const TITLES = {
  number: 'Escribe el número del código, sin el prefijo',
  code: 'De 1 a 64 letras sin tilde, números, puntos o guiones',
};
