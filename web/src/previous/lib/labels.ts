import type {
  AlertType,
  AttemptResult,
  BedSystemView,
  ClockSpeed,
  EventReceipt,
  EventType,
  LogType,
  PatientStage,
} from '../../../../src/contract.ts';

export const ALERT_LABEL: Readonly<Record<AlertType, string>> = {
  sistema_camas_caido: 'Sistema de camas caído',
  pendiente_de_box: 'Pendiente de box',
  requiere_revision: 'Requiere revisión',
  tiempo_excedido: 'Tiempo excedido',
  por_aclarar: 'Por aclarar',
  box_sin_uso: 'Box sin uso',
  saturacion: 'Saturación',
  escalamiento: 'Escalamiento',
  evento_rechazado: 'Evento rechazado',
  evento_en_conflicto: 'Evento en conflicto',
};

export const STAGE_LABEL: Readonly<Record<PatientStage, string>> = {
  esperando_triage: 'Esperando triage',
  en_cola: 'En la cola',
  en_atencion: 'En atención',
  alta: 'Con alta',
  hospitalizacion: 'En hospitalización',
};

export const EVENT_LABEL: Readonly<Record<EventType, string>> = {
  llegada: 'Llegada',
  triage: 'Triage',
  inicio_atencion: 'Inicio de atención',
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
  evento_en_conflicto: 'Evento en conflicto',
  tiempo_excedido: 'Tiempo excedido',
  escalamiento: 'Escalamiento',
  saturacion: 'Saturación',
  saturacion_sin_aviso: 'Saturación, sin aviso nuevo',
  asignacion: 'Solicitud de box',
  intento_de_asignacion: 'Intento de asignación',
  reloj: 'Reloj',
  simulador: 'Simulador',
  correccion: 'Corrección',
  anulacion: 'Anulación',
  llamado: 'Llamado',
  aclaracion: 'Aclaración',
};

export const ATTEMPT_LABEL: Readonly<Record<AttemptResult, string>> = {
  asignado: 'box asignado',
  no_disponible: 'sistema no disponible',
  tiempo_agotado: 'sin respuesta a tiempo',
  error_de_red: 'error de red',
  respuesta_invalida: 'respuesta inválida',
  rechazado: 'solicitud rechazada',
  interrumpido: 'interrumpido por un reinicio',
};

export const BED_SYSTEM_LABEL: Readonly<Record<BedSystemView['estado'], string>> = {
  disponible: 'Disponible',
  con_fallas: 'Con fallas',
  caido: 'Caído',
};

export function speedLabel(speed: ClockSpeed): string {
  return speed === 'real' ? 'Hora real' : `${speed} min por segundo`;
}
