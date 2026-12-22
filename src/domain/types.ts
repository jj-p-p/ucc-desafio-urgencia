/**
 * Tipos y firmas del dominio. Todo es puro: sin reloj, red, disco ni azar.
 * El porqué de cada regla está en docs/supuestos.md y en los ADR 0001 a 0003.
 */

/** Minutos desde 1970-01-01T00:00 tomando la hora local como si fuera UTC. */
export type Minute = number;

export type Category = 1 | 2 | 3 | 4 | 5;

// ---------------------------------------------------------------- Eventos clínicos

interface EventBase {
  readonly id: string;
  readonly patientId: string;
  readonly at: Minute;
}

export type ClinicalEvent =
  | (EventBase & { readonly kind: 'arrival' })
  | (EventBase & { readonly kind: 'triage'; readonly category: Category })
  | (EventBase & { readonly kind: 'care_start'; readonly box: string })
  | (EventBase & { readonly kind: 'discharge' })
  | (EventBase & { readonly kind: 'hospitalization' });

export type RejectionReason =
  | 'no_arrival'
  | 'no_triage'
  | 'no_care_start'
  | 'stage_already_recorded'
  | 'episode_closed'
  /** Su hora no cabe en la ventana del turno. No participa en ningún cálculo. */
  | 'outside_window';

/** Horas que acepta el turno, ambas incluidas. `eventWindow` en rules.ts la calcula. */
export interface EventWindow {
  readonly from: Minute;
  readonly to: Minute;
}

export interface Rules {
  /** Minutos objetivo desde el triage. */
  readonly targets: Readonly<Record<Category, number>>;
  /** Escala con espera estrictamente mayor que factor x objetivo. */
  readonly escalationFactor: number;
  readonly escalatingCategories: readonly Category[];
  readonly saturation: {
    readonly category: Category;
    readonly threshold: number;
    /** Se vuelve a alertar cuando pasaron esta cantidad de minutos o más. */
    readonly cooldown: number;
  };
}

// ---------------------------------------------------------------- Proyección

export type Stage = 'arrived' | 'waiting' | 'in_care' | 'discharged' | 'hospitalized';

export interface Episode {
  readonly patientId: string;
  /** `event_id` de la llegada que lo abrió. */
  readonly arrivalId: string;
  /** Solo para mostrar: cambia si llega atrasada una visita anterior. Nunca va en una clave. */
  readonly number: number;
  readonly stage: Stage;
  readonly arrivedAt: Minute;
  readonly triage: {
    readonly eventId: string;
    readonly at: Minute;
    readonly category: Category;
  } | null;
  readonly careStart: { readonly at: Minute; readonly box: string } | null;
  readonly closedAt: Minute | null;
}

export interface Escalation {
  readonly from: Category;
  readonly to: Category;
  /** Primer minuto en que se cumple la condición. No depende de cuándo se detecte. */
  readonly crossedAt: Minute;
}

/**
 * Hecho deducido de los eventos. `key` es estable: el mismo hecho tiene la misma clave aunque la
 * proyección se rehaga, y si el contenido cambia, cambia la clave. Así la aplicación sabe qué
 * registrar y qué corregir comparando solo claves.
 */
export type Fact =
  | {
      readonly type: 'transition';
      /** `transition:{eventId}` */
      readonly key: string;
      readonly at: Minute;
      readonly patientId: string;
      /** Null en una llegada: siempre abre un episodio nuevo. */
      readonly from: Stage | null;
      readonly to: Stage;
      readonly eventId: string;
    }
  | {
      readonly type: 'rejection';
      /** `rejection:{eventId}:{reason}` */
      readonly key: string;
      readonly at: Minute;
      readonly patientId: string;
      readonly eventId: string;
      readonly reason: RejectionReason;
    }
  | {
      readonly type: 'escalation';
      /** `escalation:{eventId del triage}` */
      readonly key: string;
      readonly at: Minute;
      readonly patientId: string;
      readonly from: Category;
      readonly to: Category;
      /** Motivo con la espera en el minuto del cruce. */
      readonly reason: string;
    }
  | {
      /** La espera superó el objetivo. Ocurre una vez por triage, también en C1 y C2. */
      readonly type: 'overdue';
      /** `overdue:{eventId del triage}` */
      readonly key: string;
      /** Primer minuto con espera mayor que el objetivo: en C1, uno después del triage. */
      readonly at: Minute;
      readonly patientId: string;
      readonly category: Category;
      readonly target: number;
    }
  | {
      readonly type: 'saturation';
      /** `saturation:{at}`. El conteo queda como se registró la primera vez. */
      readonly key: string;
      readonly at: Minute;
      readonly waiting: number;
    };

/** Estado del turno: función pura del conjunto de eventos, sin importar el orden de recepción. */
export interface Projection {
  readonly rules: Rules;
  readonly window: EventWindow;
  /** Un evento por identificador, en orden canónico. */
  readonly events: readonly ClinicalEvent[];
  readonly episodes: ReadonlyMap<string, readonly Episode[]>;
  readonly rejections: ReadonlyMap<string, RejectionReason>;
  /** Eventos que alguien dejó sin efecto: siguen en `events`, pero no cuentan ni se rechazan. */
  readonly annulled: ReadonlySet<string>;
  /**
   * Recibidos cuando el turno terminaba antes de su hora. Siguen rechazados aunque se extienda: a
   * quien los envió ya se le respondió.
   */
  readonly missed: ReadonlySet<string>;
  readonly saturationAlerts: ReadonlyArray<{ readonly at: Minute; readonly waiting: number }>;
}

export interface IngestResult {
  readonly projection: Projection;
  readonly outcome: 'accepted' | 'duplicate' | 'rejected';
  /** Con `duplicate`, el rechazo vigente del evento original, o null si está aceptado. */
  readonly reason: RejectionReason | null;
  /** Mismo identificador con otro contenido. Siempre va con `duplicate`. */
  readonly conflict: boolean;
  /**
   * Su hora es anterior a la del último evento de la proyección, sin contar los posteriores a la
   * ventana: un año mal escrito no puede hacer pasar por atrasado todo lo que llegue después.
   */
  readonly late: boolean;
  /** Eventos que estaban rechazados y ahora se aceptan. */
  readonly reconsidered: readonly string[];
  /** Eventos que estaban aceptados y ahora se rechazan. */
  readonly invalidated: readonly string[];
}

export type UnresolvedCause =
  /**
   * Una llegada y un triage posterior, los dos rechazados, de quien ya esperaba con ese código:
   * puede ser otra persona.
   */
  | 'duplicated_code'
  /** Llegó y no tiene triage vigente, pero se rechazó uno C1 o C2. */
  | 'uncounted_triage'
  /**
   * Triage rechazado de alguien sin episodio abierto, desde el minuto del último cierre. También
   * una llegada con su triage rechazados durante una atención que ya se cerró.
   */
  | 'missing_arrival'
  /**
   * Llegada rechazada de alguien que figura en atención desde antes. En el mismo minuto del inicio
   * solo cuenta si además hay un triage rechazado.
   */
  | 'missing_close'
  /** Está en la cola, pero desde su llegada se rechazó un triage más urgente que el vigente. */
  | 'more_urgent_triage'
  /** Está en la cola, pero otro sistema informó su salida y su paso a un box se había anulado. */
  | 'closed_after_annulment'
  /** Llegada o triage fuera de la ventana, de alguien sin episodios o posterior a su último cierre. */
  | 'outside_window';

/**
 * Persona con un evento rechazado que indica que puede estar esperando sin que la cola lo muestre
 * bien. Sale sola de la lista cuando llega el evento que falta o un inicio de atención, aunque ese
 * inicio también se rechace.
 */
export interface Unresolved {
  readonly patientId: string;
  readonly cause: UnresolvedCause;
  /** La más urgente de los triages rechazados; si no hay, la suya en la cola, o null. */
  readonly category: Category | null;
  /** Hora del primero de los eventos rechazados. */
  readonly since: Minute;
  /** Eventos rechazados que la explican, en orden canónico. */
  readonly eventIds: readonly string[];
}

/**
 * Eventos que una persona ya revisó, como `{patientId}:{eventId}`: el mismo código puede haber
 * llegado para dos personas, y aclarar a una no puede esconder a la otra.
 */
export type ClearedEvents = ReadonlySet<string>;

export interface QueueEntry {
  readonly patientId: string;
  readonly position: number;
  readonly triageCategory: Category;
  readonly effectiveCategory: Category;
  readonly triagedAt: Minute;
  readonly waited: number;
  readonly target: number;
  readonly overdue: number;
  readonly escalation: Escalation | null;
  /** Motivo con la espera al momento de la consulta. */
  readonly escalationReason: string | null;
}

/** src/domain/engine.ts exporta `engine: Engine`. */
export interface Engine {
  empty(rules: Rules, window: EventWindow): Projection;
  /** Rehace la proyección desde cero. Los identificadores repetidos se ignoran tras el primero. */
  project(
    rules: Rules,
    window: EventWindow,
    events: Iterable<ClinicalEvent>,
    annulled?: Iterable<string>,
    missed?: Iterable<string>,
  ): Projection;
  /** Mueve el fin de la ventana. Lo ya recibido no cambia de situación. */
  extendTo(projection: Projection, to: Minute): Projection;
  /** Equivale a `project` con ese evento también anulado. */
  annul(projection: Projection, eventId: string): Projection;
  /** Equivale a `project` con el evento agregado. No modifica la proyección recibida. */
  ingest(projection: Projection, event: ClinicalEvent): IngestResult;
  /** Cola a esa hora: solo considera eventos con hora menor o igual y no emite nada. */
  queueAt(projection: Projection, at: Minute): readonly QueueEntry[];
  /**
   * Hechos hasta esa hora, por hora y luego por clave. Los rechazos van todos, aunque su hora sea
   * posterior: importan desde que se reciben.
   */
  factsAt(projection: Projection, at: Minute): readonly Fact[];
  /** Personas por aclarar: primero las de triage más urgente, luego las más antiguas. */
  unresolved(projection: Projection, cleared?: ClearedEvents): readonly Unresolved[];
  currentEpisode(projection: Projection, patientId: string): Episode | null;
  /**
   * Episodio al que pertenece una llegada: el que abrió o, si fue rechazada, el que estaba abierto
   * a esa hora. Así una asignación encuentra a su persona aunque la proyección se rehaga.
   */
  episodeOf(projection: Projection, arrivalId: string): Episode | null;
  /** Si la atención ya empezó, cuenta la espera hasta ese momento. */
  escalationOf(rules: Rules, episode: Episode, at: Minute): Escalation | null;
}

// ---------------------------------------------------------------- Lectura de la entrada

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly string[] };

/** src/domain/parse.ts exporta `parser: Parser`. */
export interface Parser {
  /** Acepta solo `AAAA-MM-DDTHH:MM` con una fecha que exista. */
  parseTime(value: unknown): Parsed<Minute>;
  formatTime(at: Minute): string;
  /**
   * Valida forma, tipos, largos y campos obligatorios de un evento externo. Los identificadores
   * y el box tienen de 1 a 64 letras sin tilde, números, puntos, guiones o guiones bajos, con al
   * menos una letra o número: así caben en una clave separada por dos puntos y en una URL.
   */
  parseEvent(value: unknown): Parsed<ClinicalEvent>;
}

// ---------------------------------------------------------------- Asignación de box

export type AssignmentState =
  | {
      readonly status: 'requesting';
      readonly attempt: 0 | 1 | 2 | 3;
      /** Conserva desde cuándo está pendiente cuando la ronda es un reintento de fondo. */
      readonly pendingSince: Minute | null;
    }
  | { readonly status: 'pending'; readonly since: Minute }
  | { readonly status: 'assigned'; readonly box: string }
  | { readonly status: 'needs_review' }
  /** Empezó la atención sin box confirmado. `usedBox` es el del evento. */
  | { readonly status: 'superseded'; readonly usedBox: string }
  /** El sistema de camas reservó un box que nadie usó. */
  | { readonly status: 'orphaned'; readonly box: string; readonly usedBox: string }
  | {
      readonly status: 'closed';
      readonly box: string | null;
      /** Solo si alguien marcó `box` como revisado: el box al que pasó de verdad. */
      readonly usedBox?: string;
    };

export type AssignmentSignal =
  /**
   * También retoma una solicitud terminada: un evento atrasado puede dejar sin efecto la atención
   * que la cerró, y esa persona vuelve a la cola con la misma clave.
   */
  | { readonly type: 'round_started' }
  | { readonly type: 'attempt_started'; readonly attempt: 1 | 2 | 3 }
  | { readonly type: 'box_confirmed'; readonly box: string }
  | { readonly type: 'round_exhausted'; readonly at: Minute }
  /** Rechazo definitivo, o varias rondas seguidas que solo dieron respuestas inválidas. */
  | { readonly type: 'refused' }
  /** El servicio partió y encontró una ronda a medias. */
  | { readonly type: 'recovered'; readonly at: Minute }
  | { readonly type: 'care_started'; readonly box: string }
  /**
   * Respuesta de `GET /estado` tras empezar la atención; null si no hay box reservado. Si la
   * consulta falla no hay señal: la asignación sigue `superseded` y se vuelve a consultar.
   */
  | { readonly type: 'reservation_checked'; readonly box: string | null }
  | { readonly type: 'released_by_hand' }
  /** Se anuló el paso a `box` que cerró la solicitud: la persona vuelve a esperar. */
  | { readonly type: 'care_annulled'; readonly box: string; readonly at: Minute };

/**
 * src/domain/assignment.ts exporta `assignmentMachine: AssignmentMachine`.
 * Una señal que no corresponde al estado devuelve null y no cambia nada.
 */
export interface AssignmentMachine {
  start(): AssignmentState;
  next(state: AssignmentState, signal: AssignmentSignal): AssignmentState | null;
}
