/**
 * Contrato HTTP entre el servicio y sus clientes.
 *
 * Los campos van en español, igual que en los datos de entrada. Solo contiene tipos y constantes
 * planas: lo importan el servidor y la interfaz web.
 *
 * Todas las rutas de un turno cuelgan de `/api/turnos/{turno_id}`.
 */

// ---------------------------------------------------------------- Valores base

/** Hora clínica local sin zona, con precisión de minuto: `2026-12-16T11:05`. */
export type LocalDateTime = string;

/** Instante real en ISO 8601 UTC: `2026-12-22T14:03:11.250Z`. */
export type Instant = string;

/** Categoría de triage: 1 es la más urgente. */
export type CategoryNumber = 1 | 2 | 3 | 4 | 5;

/**
 * Quién informó un hecho: otro sistema o un archivo, una persona en el tablero, o la simulación.
 * Se deduce del prefijo del `event_id`: `tablero-` y `SIM-` están reservados.
 */
export type Origin = 'sistema' | 'tablero' | 'simulacion';

export const API_PREFIX = '/api';

// ---------------------------------------------------------------- Eventos de entrada

/**
 * Los identificadores y el box tienen de 1 a 64 letras sin tilde, números, puntos, guiones o
 * guiones bajos, con al menos una letra o número.
 */
interface IncomingEventBase {
  event_id: string;
  paciente_id: string;
  fecha_hora: LocalDateTime;
}

export type IncomingEvent =
  | (IncomingEventBase & { tipo: 'llegada' | 'alta' | 'hospitalizacion' })
  | (IncomingEventBase & { tipo: 'triage'; categoria: CategoryNumber })
  | (IncomingEventBase & { tipo: 'inicio_atencion'; box: string });

export type EventType = IncomingEvent['tipo'];

export type RejectionCode =
  | 'sin_llegada'
  | 'sin_triage'
  | 'sin_atencion'
  | 'etapa_ya_registrada'
  | 'episodio_cerrado'
  /** Más de 24 horas antes del inicio del turno, o después de su fin. Queda registrado. */
  | 'fuera_de_ventana';

/** Respuesta a cada evento recibido. */
export interface EventReceipt {
  event_id: string;
  resultado: 'aceptado' | 'duplicado' | 'rechazado';
  /** La hora del evento es anterior a la del último evento ya procesado. */
  atrasado: boolean;
  /** El `event_id` ya existía con otro contenido. Se conserva el primero. */
  conflicto: boolean;
  /**
   * Con `duplicado`, el rechazo vigente del evento original, o null si está aceptado. Así, quien
   * reintenta porque perdió la primera respuesta se entera de que fue rechazado.
   */
  codigo_rechazo: RejectionCode | null;
  motivo: string | null;
  /** Eventos antes rechazados que este evento permitió aceptar. */
  reconsiderados: string[];
  /** Eventos antes aceptados que dejan de valer por este evento atrasado. */
  invalidados: string[];
  /** Solo en la respuesta de un turno simulado: el evento se acepta igual, pero no es real. */
  turno_simulado?: true;
}

/** Línea de un lote que no se pudo leer como evento. No entra al diario. */
export interface InvalidLine {
  linea: number;
  mensaje: string;
}

/**
 * Respuesta de `POST /eventos/lote`. El lote no es atómico: cada línea se resuelve sola y otras
 * solicitudes pueden intercalarse.
 */
export interface BatchReceipt {
  recibidos: number;
  aceptados: number;
  duplicados: number;
  rechazados: number;
  invalidos: InvalidLine[];
  resultados: EventReceipt[];
  /** Null si se procesó todo. Si el turno llegó a su tope, desde qué línea no se guardó nada. */
  sin_procesar: { desde_linea: number; cantidad: number; mensaje: string } | null;
  turno_simulado?: true;
}

// ---------------------------------------------------------------- Órdenes del tablero

/**
 * Una orden es algo que una persona dice en el tablero. El servicio pone el código del evento y la
 * hora del turno; `hora` se indica solo si ya ocurrió, y nunca es posterior al reloj.
 *
 * `visita` es una marca opaca: se devuelve tal como vino en la fila. Si otra pantalla cambió algo
 * de esa visita que la deja atrasada, la orden da 409 y no cambia nada.
 */
export interface ArrivalOrder {
  hora?: LocalDateTime;
}

export interface TriageOrder {
  visita: string;
  categoria: CategoryNumber;
  hora?: LocalDateTime;
  /** `evento_anulable` del triage mal anotado. Conserva su hora: no se combina con `hora`. */
  corrige?: string;
  /** Empeoró mientras esperaba. No cambia su categoría ni su lugar: queda por aclarar. */
  empeoro?: boolean;
}

export interface CareOrder {
  visita: string;
  box: string;
  hora?: LocalDateTime;
  /** `evento_anulable` del paso a un box equivocado. Conserva su hora. */
  corrige?: string;
  /**
   * Pasa aunque haya alguien en ese box. Solo para una persona con triage C1: con otra categoría la
   * orden da 400. Sin esto, un box en uso da 409 y dice quién está.
   */
  compartir?: true;
}

export type DischargeType = 'alta' | 'hospitalizacion';

export interface DischargeOrder {
  visita: string;
  tipo: DischargeType;
  hora?: LocalDateTime;
}

export type AnnulmentReason = 'persona_equivocada' | 'no_entro' | 'error_de_registro';

export interface AnnulmentOrder {
  motivo: AnnulmentReason;
}

/** `eventos` es la lista que muestra el aviso. Si cambió, la orden da 409. */
export interface ClarificationOrder {
  eventos: string[];
}

/** «Sigue aquí»: la persona no ha salido de su box. */
export interface StayOrder {
  visita: string;
}

/** `fin` es el que muestra la pantalla: dos pantallas a la vez extienden una sola vez. */
export interface ExtensionOrder {
  fin: LocalDateTime;
}

/** `vez` es la que muestra la fila, 0 si no hay llamado. Si no es la vigente, no hace nada. */
export interface CallOrder {
  visita: string;
  box: string;
  vez: number;
}

export interface CallAnnulmentOrder {
  visita: string;
  vez: number;
}

/** Cómo quedó la persona. 201 si la orden cambió algo; 200 si ya estaba así. */
export interface OrderResponse {
  /** Null si no le queda ninguna visita, porque se anuló su llegada. */
  episodio: EpisodeView | null;
  /** Último paso que se puede anular, o null si no hay o lo informó otro sistema. */
  evento_anulable: string | null;
}

/** Llamado vigente a un box. No mueve a nadie en la cola. */
export interface CallView {
  box: string;
  vez: number;
  /** Hora real: la pantalla pública lo deja de mostrar a los 5 minutos. */
  llamado_en: Instant;
  minutos: number;
}

export interface CallResponse {
  llamado: CallView | null;
}

/** Lo único que ve la sala de espera: sin categoría, hora ni lugar en la cola. */
export interface PublicCalls {
  simulada?: true;
  llamados: {
    paciente_id: string;
    /** Null si el nombre no es `BOX-` y un número. */
    box: string | null;
    /** Cambia cuando se repite el llamado. */
    aviso: number;
  }[];
}

// ---------------------------------------------------------------- Asignación de box

export type AssignmentStatus =
  | 'solicitando'
  | 'pendiente_de_box'
  | 'asignado'
  | 'requiere_revision'
  | 'reemplazada'
  /** Ya no ocurre: si la persona pasó a otro box, la solicitud queda `cerrada`. */
  | 'box_sin_uso'
  | 'cerrada';

export type AttemptResult =
  | 'asignado'
  | 'no_disponible'
  | 'tiempo_agotado'
  | 'error_de_red'
  | 'respuesta_invalida'
  | 'rechazado'
  | 'interrumpido';

export interface AssignmentView {
  /**
   * Identifica la asignación y es la clave de idempotencia que viaja al sistema de camas:
   * fecha de la llegada, paciente y `event_id` de la llegada, separados por dos puntos. Se fija al
   * pedir box por primera vez y no cambia, aunque un evento atrasado renumere los episodios.
   */
  clave: string;
  paciente_id: string;
  estado: AssignmentStatus;
  /** Box informado por el sistema de camas; no garantiza que esté libre. */
  box: string | null;
  /** Rondas iniciadas. Cada ronda tiene hasta 3 intentos. */
  rondas: number;
  /** Intento en curso dentro de la ronda (1 a 3), o null si no hay ninguno. */
  intento_actual: 1 | 2 | 3 | null;
  intentos_totales: number;
  ultimo_resultado: AttemptResult | null;
  solicitada_en: LocalDateTime;
  /**
   * Desde cuándo está pendiente, o null si no lo está. Se mantiene mientras un reintento de fondo
   * está en `solicitando`: para la pantalla y las métricas, esa persona sigue pendiente de box.
   */
  pendiente_desde: LocalDateTime | null;
}

// ---------------------------------------------------------------- Cola

/** Fila de la cola. Los cuatro primeros campos usan los nombres de los ejemplos oficiales. */
export interface QueueRow {
  paciente_id: string;
  categoria_efectiva: CategoryNumber;
  escalada: boolean;
  motivo: string | null;
  posicion: number;
  categoria_triage: CategoryNumber;
  hora_triage: LocalDateTime;
  espera_min: number;
  /** Objetivo de la categoría de triage; no cambia al escalar. */
  objetivo_min: number;
  /** Minutos por sobre el objetivo; 0 si está dentro. */
  excedido_min: number;
  /** Su solicitud abierta. El box puede estar en uso: lo dice `boxes`. */
  asignacion: AssignmentView | null;
  /** Marca opaca de la visita, para las órdenes. */
  visita: string;
  /** Su triage, si se registró en el tablero. Null si lo informó otro sistema. */
  evento_anulable: string | null;
  llamado: CallView | null;
  /** La última corrección de su categoría, o null. */
  triage_corregido: { categoria_anterior: CategoryNumber; hora: LocalDateTime } | null;
  /** Se anuló su paso por ser la persona equivocada y falta saber quién entró a ese box. */
  paso_por_registrar: { box: string; hora: LocalDateTime; evento: string } | null;
}

/** `GET /cola?corte=...`. Consultar la cola nunca emite alertas ni cambia el estado. */
export interface QueueResponse {
  corte: LocalDateTime;
  cola: QueueRow[];
}

/** Persona que llegó y todavía no tiene triage: no está en la cola, pero queda a la vista. */
export interface UntriagedRow {
  paciente_id: string;
  hora_llegada: LocalDateTime;
  espera_min: number;
  visita: string;
  /** Su llegada, si se registró en el tablero. */
  evento_anulable: string | null;
}

/** Persona en atención. Primero quien más lleva. */
export interface CareRow {
  paciente_id: string;
  visita: string;
  /** Su paso a box, si se registró en el tablero. */
  evento_anulable: string | null;
  box: string;
  categoria_triage: CategoryNumber;
  desde: LocalDateTime;
  /** Desde que pasó, aunque alguien haya confirmado que sigue ahí. */
  minutos: number;
  /**
   * `por_confirmar` con más de 90 minutos desde que pasó o desde que alguien confirmó que sigue
   * ahí; `atrasada` con más de 180. No es una alerta y nunca le da la salida.
   */
  salida: 'en_plazo' | 'por_confirmar' | 'atrasada';
  /** Última vez que alguien confirmó que sigue ahí. */
  confirmada_a_las: LocalDateTime | null;
}

/** Personas en atención cuya salida quizá nadie registró. */
export interface UnconfirmedExits {
  /** Con más de 90 minutos, incluidas las atrasadas. */
  total: number;
  /** Con más de 180. */
  atrasadas: number;
}

/**
 * Lo que figura en un box. No dice si está libre: el sistema de camas no lo informa. Los nombres se
 * comparan sin distinguir mayúsculas.
 */
export interface BoxView {
  box: string;
  en_atencion: string[];
  /** A quiénes se lo asignó el sistema de camas y todavía no pasan. */
  asignado_a: string[];
  /** Siempre vacía: un box que quedó sin uso no necesita que nadie lo revise. */
  sin_uso: { paciente_id: string; clave: string }[];
  /** Se anuló el paso de esa persona por no ser ella, y falta registrar quién entró. */
  paso_por_registrar: { paciente_id: string; hora: LocalDateTime; evento: string } | null;
}

/**
 * Persona que puede estar esperando sin que la cola lo muestre bien, porque un evento suyo se
 * rechazó o no se guardó. Sale de la lista cuando llega el evento que falta o empieza la atención.
 * `codigo_repetido`, `salida_tras_anular` y `evento_no_registrado` también se cierran con una
 * aclaración. Una fila por persona: la más urgente.
 */
export interface UnresolvedRow {
  paciente_id: string;
  causa:
    | 'falta_llegada'
    | 'falta_cierre'
    | 'triage_mas_urgente'
    | 'fuera_de_ventana'
    /** Una llegada y un triage rechazados: puede ser otra persona con el mismo código. */
    | 'codigo_repetido'
    /** Llegó, y su triage C1 o C2 no cuenta. */
    | 'triage_sin_vigencia'
    /** Se anuló su paso a box y después otro sistema informó su salida. */
    | 'salida_tras_anular'
    /** Un evento suyo no se guardó: su código ya era de otra persona o de otro hecho. */
    | 'evento_no_registrado';
  /** La más urgente de los triages rechazados, o null si no hay. */
  categoria: CategoryNumber | null;
  /** Hora del primero de los eventos rechazados. */
  desde: LocalDateTime;
  eventos: string[];
  /** Qué pasó y qué evento falta, en una frase. */
  mensaje: string;
  /** Su última visita, para registrar la salida que falta; null si no tiene ninguna. */
  visita: string | null;
  /** Hora del triage que da `categoria`, o null si no hay. */
  hora_categoria: LocalDateTime | null;
  /** Quién informó ese triage o, si no hay, el primero de los eventos. */
  origen: Origin;
}

// ---------------------------------------------------------------- Alertas

/**
 * Nivel de cada tipo:
 * 1: `sistema_camas_caido`, `pendiente_de_box`, `requiere_revision`; `tiempo_excedido` en C1;
 *    `por_aclarar` con un triage C1 o C2.
 * 2: `tiempo_excedido` y `por_aclarar` en los demás casos, `saturacion`, `box_sin_uso`.
 * 3: `escalamiento`, `evento_rechazado`, `evento_en_conflicto`.
 */
export type AlertType =
  | 'sistema_camas_caido'
  | 'pendiente_de_box'
  | 'requiere_revision'
  | 'tiempo_excedido'
  | 'por_aclarar'
  | 'box_sin_uso'
  /** Como máximo una por hora del turno. Sigue vigente mientras se supere el umbral. */
  | 'saturacion'
  | 'escalamiento'
  | 'evento_rechazado'
  | 'evento_en_conflicto';

export interface AlertView {
  alerta_id: string;
  tipo: AlertType;
  /** 1: actuar ya. 2: revisar. 3: informar. */
  nivel: 1 | 2 | 3;
  hora: LocalDateTime;
  paciente_id: string | null;
  mensaje: string;
  /** Falso cuando la causa se resolvió o un evento atrasado la dejó sin efecto. */
  vigente: boolean;
}

// ---------------------------------------------------------------- Bitácora

export type LogType =
  | 'cambio_de_estado'
  | 'evento_rechazado'
  | 'evento_en_conflicto'
  | 'tiempo_excedido'
  | 'escalamiento'
  | 'saturacion'
  /** Hora de saturación que apareció por un evento atrasado, con un aviso ya dado hace menos de una hora. */
  | 'saturacion_sin_aviso'
  | 'asignacion'
  | 'intento_de_asignacion'
  | 'reloj'
  | 'simulador'
  | 'correccion'
  /** Se anuló o se corrigió un paso registrado en el tablero. */
  | 'anulacion'
  | 'llamado'
  | 'aclaracion';

/** Registro de solo agregar. Una corrección es una entrada nueva que apunta a la anterior. */
export interface LogEntryView {
  secuencia: number;
  tipo: LogType;
  /** Hora clínica en que ocurrió el hecho. */
  hora: LocalDateTime;
  /** Hora clínica del turno en que el servicio lo registró. */
  registrada_a_las: LocalDateTime;
  /** Instante real en que se guardó. */
  registrada_en: Instant;
  paciente_id: string | null;
  estado_anterior: string | null;
  estado_nuevo: string | null;
  detalle: string;
  /** Secuencia de la entrada que esta corrección deja sin efecto. */
  corrige: number | null;
  /** Null si no viene de un evento ni de una orden. */
  origen: Origin | null;
}

export interface LogResponse {
  entradas: LogEntryView[];
  /** Valor para `?desde=` de la página siguiente, o null si no hay más. */
  siguiente: number | null;
}

// ---------------------------------------------------------------- Relevo

/** Lo que cambió entre dos horas del turno. `cola.antes + triages - pasos_a_box = cola.ahora`. */
export interface HandoverResponse {
  desde: LocalDateTime;
  hora: LocalDateTime;
  cola: { antes: number; ahora: number };
  excedidos: { antes: number; ahora: number };
  llegadas: number;
  triages: number;
  pasos_a_box: number;
  salidas: number;
  /** A la hora del relevo, no desde `desde`. */
  salidas_por_confirmar: UnconfirmedExits;
  /** Sin contar las correcciones. */
  anulaciones: number;
  llegadas_anuladas: { paciente_id: string; hora: LocalDateTime }[];
  /** De categoría. */
  correcciones: { total: number; bajaron: number };
  /** `hasta` es null si sigue sin responder. */
  camas_sin_respuesta: { desde: LocalDateTime; hasta: LocalDateTime | null }[];
}

// ---------------------------------------------------------------- Paciente

export type PatientStage =
  'esperando_triage' | 'en_cola' | 'en_atencion' | 'alta' | 'hospitalizacion';

export interface EpisodeView {
  /** Número para mostrar. Puede cambiar si llega atrasada una visita anterior. */
  episodio: number;
  etapa: PatientStage;
  hora_llegada: LocalDateTime;
  hora_triage: LocalDateTime | null;
  categoria_triage: CategoryNumber | null;
  categoria_efectiva: CategoryNumber | null;
  hora_escalamiento: LocalDateTime | null;
  hora_atencion: LocalDateTime | null;
  box: string | null;
  hora_cierre: LocalDateTime | null;
  visita: string;
}

export interface PatientResponse {
  paciente_id: string;
  episodios: EpisodeView[];
  asignaciones: AssignmentView[];
  historial: LogEntryView[];
  evento_anulable: string | null;
}

// ---------------------------------------------------------------- Turno y reloj

/** `real` sigue la hora: un minuto por minuto. Los números son minutos clínicos por segundo. */
export const CLOCK_SPEEDS = ['real', 0.5, 1, 5, 15] as const;
export type ClockSpeed = (typeof CLOCK_SPEEDS)[number];

export interface ClockView {
  hora: LocalDateTime;
  estado: 'en_pausa' | 'en_marcha';
  velocidad: ClockSpeed;
  /**
   * El reloj va de `inicio` a `fin`: 24 horas, más 12 por cada extensión. El turno terminó cuando
   * `hora` es igual a `fin`. Se aceptan eventos desde 24 horas antes de `inicio`, para incluir a
   * quienes ya estaban esperando.
   */
  inicio: LocalDateTime;
  fin: LocalDateTime;
  /** Eventos de la jornada cargada que aún no llegan. */
  eventos_por_reproducir: number;
  /** Hora del último evento de la jornada cargada, o null si no hay jornada. */
  ultimo_evento_guion: LocalDateTime | null;
  /**
   * Por qué se detuvo solo: terminó la jornada; en un turno simulado nadie ha movido a nadie hace
   * una hora; o ya no cabe ni un paso ni una salida simulados.
   */
  aviso: 'fin_de_jornada' | 'sin_pasos' | 'tope_de_eventos' | null;
  /** Turno `en_vivo` que estuvo 5 minutos o más sin avanzar y volvió a la hora real. */
  salto: { desde: LocalDateTime; hasta: LocalDateTime } | null;
}

export type ClockCommand =
  | { accion: 'reproducir'; velocidad: ClockSpeed }
  | { accion: 'pausar' }
  /** Avanza de inmediato y procesa lo que haya hasta esa hora. No se puede retroceder. */
  | { accion: 'avanzar'; hasta: LocalDateTime };

/** `POST /api/turnos`. */
export interface CreateTurnRequest {
  /**
   * - `oficial` carga la jornada de ejemplo y parte en pausa.
   * - `vacio` espera eventos externos y parte en marcha a ritmo `real`. Sirve para cargar datos.
   * - `en_vivo` sigue la hora real: no se pausa ni se adelanta, se extiende solo y rechaza, sin
   *   guardarlo, un evento más de 5 minutos adelantado.
   * - `simulada` genera personas y, según `decide`, también a quién pasar.
   */
  datos: 'oficial' | 'vacio' | 'en_vivo' | 'simulada';
  /** Quién pasa a las personas a un box. Obligatorio con `simulada`, y solo ahí. */
  decide?: 'persona' | 'simulacion';
  /**
   * Inicio del turno. Obligatorio con `vacio` y `en_vivo`. No se admite con `oficial`, que empieza
   * a la hora del primer evento de la jornada: `2026-12-16T06:00`.
   */
  inicio?: LocalDateTime;
  /** Semilla del simulador de camas. Si falta, la elige el servidor y queda visible. */
  semilla?: number;
}

export interface TurnView {
  /** Identificador imposible de adivinar: quien lo tiene puede operar el turno. */
  turno_id: string;
  datos: CreateTurnRequest['datos'];
  creado_en: Instant;
  /** Cuándo se elimina si nadie lo usa. Null mientras haya una pantalla conectada. */
  expira_en: Instant | null;
  /** Null si el turno no es simulado. */
  decide: 'persona' | 'simulacion' | null;
  /** Abre la pantalla de la sala de espera, y nada más. No permite llegar al turno. */
  codigo_llamados: string;
  registros: RecordsView;
}

/**
 * Lugar que queda para registrar. Siempre se guarda el necesario para el triage, el paso y la salida
 * de quienes ya están.
 */
export interface RecordsView {
  /** `sin_llegadas`: no entra nadie nuevo, pero quienes ya están siguen. `lleno`: no cabe nada. */
  estado: 'con_lugar' | 'por_llenarse' | 'sin_llegadas' | 'lleno';
  /** Personas nuevas que caben, no registros. */
  quedan: number;
}

// ---------------------------------------------------------------- Sistema de camas y simulador

/** Lo que el servicio observa en sus intentos. La caída simulada va aparte, en `SimulatorView`. */
export interface BedSystemView {
  /** `caido` desde 15 fallas seguidas; `con_fallas` desde la primera. Vuelve con un éxito. */
  estado: 'disponible' | 'con_fallas' | 'caido';
  fallas_seguidas: number;
  /** Hora real, y se renueva aunque no haya box: para mostrar, `ultimo_box_a_las`. */
  ultimo_exito_en: Instant | null;
  /** Hora del turno en que confirmó el último box, o null si aún no confirma ninguno. */
  ultimo_box_a_las: LocalDateTime | null;
  /** Hora del turno en que dejó de responder o volvió a hacerlo, o null si nunca cayó. */
  desde: LocalDateTime | null;
}

/** Control de la demostración; no es parte del contrato del sistema de camas. */
export interface SimulatorView {
  semilla: number;
  caido: boolean;
  /** Factor aplicado a latencias, límites y pausas: 1 es tiempo real; 0.1, modo rápido. */
  escala_de_tiempo: number;
}

export interface SimulatorCommand {
  caido: boolean;
}

// ---------------------------------------------------------------- Tablero

export interface CategorySummary {
  categoria: CategoryNumber;
  esperando: number;
  excedidos: number;
}

/** Por categoría de triage, la que fija el objetivo. */
export interface TriageSummary {
  categoria: CategoryNumber;
  objetivo_min: number;
  esperando: number;
  excedidos: number;
  /** Quien más minutos lleva por sobre su objetivo, o null si nadie lo excede. */
  mas_excedida: string | null;
  /** Quien excederá antes su objetivo entre quienes aún no lo exceden, o null. */
  proxima_a_exceder: string | null;
}

export interface BoardSummary {
  esperando: number;
  sin_triage: number;
  por_aclarar: number;
  en_atencion: number;
  salidas_por_confirmar: UnconfirmedExits;
  excedidos: number;
  pendientes_de_box: number;
  /** Por categoría efectiva, siempre de C1 a C5. */
  por_categoria: CategorySummary[];
  /** Siempre de C1 a C5. */
  por_triage: TriageSummary[];
  /** Situación actual. Que sea verdadera no emite una alerta: eso ocurre al procesar eventos. */
  saturacion: { esperando_c3: number; umbral: number; sobre_umbral: boolean };
}

/** Evento recibido. Los campos del recibo son los que se respondieron al recibirlo. */
export interface RecentEvent extends EventReceipt {
  evento: IncomingEvent;
  /** Situación actual: un evento atrasado puede haberla cambiado. */
  vigente: {
    aceptado: boolean;
    codigo_rechazo: RejectionCode | null;
    motivo: string | null;
    anulado: boolean;
  };
  origen: Origin;
}

/** `GET /tablero` y evento `tablero` de `GET /stream`: todo lo que la pantalla necesita. */
export interface Board {
  /** Cambia cada vez que parte el servicio. */
  arranque: string;
  /**
   * Crece con cada cambio dentro del mismo `arranque`. El cliente descarta una versión igual o menor
   * a la que muestra solo si el `arranque` es el mismo; si es otro, siempre acepta el tablero.
   */
  version: number;
  turno: TurnView;
  reloj: ClockView;
  resumen: BoardSummary;
  /** Quien sigue es `cola[0]`. Esta es la primera persona a la que nadie ha pedido box. */
  siguiente_sin_box: string | null;
  cola: QueueRow[];
  esperando_triage: UntriagedRow[];
  por_aclarar: UnresolvedRow[];
  en_atencion: CareRow[];
  /** BOX-1 a BOX-8 y cualquier otro donde figure alguien. Son nombres, no cupos. */
  boxes: BoxView[];
  /**
   * Vigentes y las 50 más recientes sin vigencia, de más a menos urgente. Dentro de cada nivel, las
   * vigentes van en el orden de la cola: la banda nombra solo a las primeras.
   */
  alertas: AlertView[];
  sistema_camas: BedSystemView;
  simulador: SimulatorView;
  /** Últimos 50 eventos recibidos, del más reciente al más antiguo. */
  eventos_recientes: RecentEvent[];
}

// ---------------------------------------------------------------- Métricas

export interface CategoryMetrics {
  /** Categoría de triage: la que fija el objetivo. */
  categoria: CategoryNumber;
  esperando: number;
  excedidos_esperando: number;
  atendidos: number;
  atendidos_fuera_de_objetivo: number;
  espera_mediana_min: number | null;
  espera_p90_min: number | null;
}

export interface MetricsResponse {
  hora: LocalDateTime;
  eventos: {
    recibidos: number;
    aceptados: number;
    duplicados: number;
    /** Rechazos vigentes; no cuenta los reconsiderados. */
    rechazados: number;
    atrasados: number;
    en_conflicto: number;
    /** Registrados en el tablero y dejados sin efecto. No cuentan como aceptados ni rechazados. */
    anulados: number;
  };
  esperas: CategoryMetrics[];
  escalamientos: number;
  /** Avisos dados; no cuenta las entradas `saturacion_sin_aviso`. */
  alertas_saturacion: number;
  camas: {
    solicitudes: number;
    intentos: number;
    /** Intentos 2 y 3 de cada ronda. */
    reintentos: number;
    intentos_por_resultado: Record<AttemptResult, number>;
    rondas: number;
    rondas_agotadas: number;
    pendientes: number;
    pendiente_mas_antiguo_min: number | null;
    /** Boxes asignados a alguien que pasó a otro. */
    boxes_sin_uso: number;
    /** Milisegundos reales entre la solicitud y el box confirmado. */
    hasta_box_ms: { mediana: number | null; p95: number | null };
  };
}

// ---------------------------------------------------------------- Salud y errores

export interface HealthResponse {
  estado: 'ok';
  turnos_activos: number;
}

export type ErrorCode =
  | 'solicitud_invalida'
  | 'no_encontrado'
  | 'turno_no_encontrado'
  | 'paciente_no_encontrado'
  | 'metodo_no_permitido'
  | 'estado_no_permite'
  | 'cuerpo_demasiado_grande'
  | 'tipo_de_contenido'
  | 'demasiadas_solicitudes'
  | 'limite_del_turno'
  | 'sin_capacidad'
  | 'error_interno';

export interface ErrorResponse {
  error: {
    codigo: ErrorCode;
    mensaje: string;
    detalles?: string[];
  };
}

/**
 * Código HTTP de cada error. Los 429 y 503 llevan `Retry-After`. `limite_del_turno` es el tope de
 * eventos: no se libera, así que esperar no sirve y no lleva `Retry-After`.
 */
export const ERROR_STATUS: Readonly<Record<ErrorCode, number>> = {
  solicitud_invalida: 400,
  no_encontrado: 404,
  turno_no_encontrado: 404,
  paciente_no_encontrado: 404,
  metodo_no_permitido: 405,
  estado_no_permite: 409,
  cuerpo_demasiado_grande: 413,
  tipo_de_contenido: 415,
  demasiadas_solicitudes: 429,
  limite_del_turno: 403,
  sin_capacidad: 503,
  error_interno: 500,
};

/**
 * Rutas del servicio.
 *
 * | Método y ruta                          | Entrada            | Éxito                     |
 * | -------------------------------------- | ------------------ | ------------------------- |
 * | GET /api/salud                         |                    | 200 HealthResponse        |
 * | POST /api/turnos                       | CreateTurnRequest  | 201 Board                 |
 * | DELETE /api/turnos/:t                  |                    | 204                       |
 * | GET /api/turnos/:t/tablero             |                    | 200 Board                 |
 * | GET /api/turnos/:t/stream              |                    | 200 text/event-stream     |
 * | GET /api/turnos/:t/cola?corte=         |                    | 200 QueueResponse         |
 * | POST /api/turnos/:t/eventos            | IncomingEvent      | 201, 200 o 409 (abajo)    |
 * | POST /api/turnos/:t/eventos/lote       | JSON Lines         | 200 BatchReceipt          |
 * | GET /api/turnos/:t/pacientes/:p        |                    | 200 PatientResponse       |
 * | POST /api/turnos/:t/pacientes/:p/asignacion |               | 202 AssignmentView        |
 * | POST /api/turnos/:t/asignaciones/:clave/cierre |            | 200 AssignmentView        |
 * | POST /api/turnos/:t/pacientes/:p/llegada | ArrivalOrder     | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/pacientes/:p/triage | TriageOrder       | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/pacientes/:p/atencion | CareOrder       | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/pacientes/:p/salida | DischargeOrder    | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/eventos/:e/anulacion | AnnulmentOrder   | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/pacientes/:p/aclaracion | ClarificationOrder | 201 o 200 OrderResponse |
 * | POST /api/turnos/:t/pacientes/:p/permanencia | StayOrder  | 201 o 200 OrderResponse   |
 * | POST /api/turnos/:t/pacientes/:p/llamado | CallOrder        | 201 o 200 CallResponse    |
 * | POST /api/turnos/:t/pacientes/:p/llamado/anulacion | CallAnnulmentOrder | 200 CallResponse |
 * | POST /api/turnos/:t/extension          | ExtensionOrder     | 201 o 200 Board           |
 * | GET /api/turnos/:t/relevo?desde=       |                    | 200 HandoverResponse      |
 * | GET /api/turnos/:t/bitacora?orden=&desde=&limite= |         | 200 LogResponse           |
 * | GET /api/turnos/:t/metricas            |                    | 200 MetricsResponse       |
 * | PUT /api/turnos/:t/reloj               | ClockCommand       | 200 Board                 |
 * | PUT /api/turnos/:t/simulador           | SimulatorCommand   | 200 SimulatorView         |
 * | GET /api/llamados/:codigo              |                    | 200 PublicCalls           |
 *
 * `POST /eventos` devuelve siempre un EventReceipt: 201 si se aceptó, 200 si es un duplicado y
 * 409 si se rechazó, también por estar fuera de la ventana. Un duplicado de un evento rechazado da
 * 200 con su `codigo_rechazo`. Un cuerpo que no es un evento válido da 400 con ErrorResponse y no
 * queda registrado.
 *
 * `POST /eventos/lote` recibe `application/x-ndjson`; los demás cuerpos son `application/json`.
 *
 * `GET /cola` sin `corte` usa la hora del turno. `GET /bitacora` entrega desde la secuencia siguiente
 * a `desde`, 0 si falta, y hasta `limite` entradas: de 1 a 200, y 200 si falta. Con `orden=desc`
 * entrega las anteriores a `desde`, y sin él, las más nuevas. `GET /relevo` sin `desde` mira las
 * últimas tres horas.
 *
 * Las órdenes responden 201 si cambiaron algo y 200 si ya estaba así. Con 409 no cambió nada, y el
 * mensaje dice dónde está la persona. Con el turno terminado solo se registra lo que ocurrió antes
 * del fin y se corrige lo ya escrito; para lo demás hay que extenderlo.
 *
 * `POST .../asignacion` pide box para alguien que está en la cola; si no lo está, da 409. Responde
 * antes de saber el resultado, que llega en el tablero. Es idempotente: si la solicitud está en curso
 * o ya tiene box devuelve la misma. Si está pendiente o requiere revisión, inicia otra ronda con la
 * misma clave.
 *
 * `POST .../cierre` confirma que una persona liberó a mano un box sin uso.
 */

/**
 * Evento del stream con el tablero completo. Sin cambios se repite cada 15 segundos, para que la
 * página note un corte silencioso: un comentario del protocolo no le llega.
 */
export const STREAM_BOARD_EVENT = 'tablero';

/** Evento del stream cuando el turno se eliminó o venció. El cliente no debe reconectar. */
export const STREAM_END_EVENT = 'fin';
