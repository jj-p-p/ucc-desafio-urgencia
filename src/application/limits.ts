/** Límites de la demostración. El razonamiento está en docs/decisiones/ADR-0007. */
export const LIMITS = {
  // Capacidad de todo el servicio
  maxTurns: 100,
  maxStreams: 200,
  /** Rondas al sistema de camas en curso, sumando todos los turnos. */
  maxConcurrentRounds: 100,

  // Por turno
  /** Cuenta desde la última solicitud o desde que se fue la última pantalla. */
  turnIdleMinutes: 120,
  /**
   * El mismo plazo, si queda una solicitud de box sin resolver o, en vivo, alguien en la cola, en
   * triage o en atención. Con los cupos llenos vale el corto.
   */
  turnIdleWithPendingMinutes: 1_440,
  /** El último uso se guarda como máximo con esta frecuencia. */
  lastUseSaveMs: 60_000,
  maxEventsPerTurn: 2_000,
  /** Cuenta todas las recepciones, incluidas las duplicadas. */
  maxReceiptsPerTurn: 6_000,
  /** A mano: unos 50 días. */
  maxExtensions: 100,
  maxStreamsPerTurn: 10,
  maxConcurrentRoundsPerTurn: 8,
  /** Para una C1: las solicitudes de los demás no pueden dejarla sin pedir box. */
  maxConcurrentRoundsForC1: 16,
  /** Sin pantallas durante este tiempo, el reloj se pausa solo. No rige a ritmo `real`. */
  playbackIdleMinutes: 5,

  // Por origen (dirección de red)
  turnsPerOriginPerHour: 60,
  requestsPerOriginPerMinute: 600,

  // Solicitudes HTTP
  maxBodyBytes: 16_384,
  maxBatchBytes: 524_288,
  /** Las inválidas también cuestan: en 524 KB caben 262.144 líneas de un byte. */
  maxBatchLines: 6_000,
  /** Un grupo del lote termina al llegar a cualquiera de los dos; luego se cede el control. */
  batchGroupLines: 50,
  batchGroupMs: 50,
  requestTimeoutMs: 10_000,
  maxLogPage: 200,

  /** Cada paso del reloj en marcha se guarda en una sola transacción. */
  clockTickMs: 250,

  // Envío de tableros por el stream
  boardIntervalMs: 250,
  streamHeartbeatMs: 15_000,
} as const;

/** Segundo plano de las asignaciones, en tiempo real antes de aplicar la escala. */
export const BACKGROUND = {
  /** Pausa tras una ronda o una consulta fallida, antes de probar con la siguiente. */
  probePauseMs: 15_000,
  /** Tras el último envío, antes de consultar si quedó un box reservado (máximo del contrato: 6 s). */
  reservationCheckMs: 10_000,
  /** Rondas seguidas de una clave con solo respuestas inválidas para pasar a revisión. */
  invalidRoundsToReview: 3,
  /** Fallas seguidas para dar por caído el sistema de camas. */
  downAfterFailures: 15,
} as const;
