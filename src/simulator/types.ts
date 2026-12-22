/**
 * Sistema de camas simulado. Representa un sistema externo: el servicio lo usa solo por HTTP.
 *
 * Contrato (sistema_camas_simulado.md):
 * - POST /asignar  {"paciente_id","clave"} -> 200 {"paciente_id","box"} | 503
 * - GET  /estado   -> 200 StateBody | 503 si está caído
 *
 * Cada espacio es un sistema de camas independiente y cuelga de `/espacios/{id}`. La raíz es el
 * espacio `principal`, que cumple el contrato tal como está escrito.
 */

export interface StateBody {
  asignaciones: Array<{ paciente_id: string; clave: string; box: string }>;
}

export interface SimulatorOptions {
  /** Semilla de los espacios que no definan otra. */
  readonly seed: number;
  /** 1 es tiempo real; 0.1 divide las esperas por 10. */
  readonly timeScale: number;
  /** Archivo SQLite propio, o `:memory:`. */
  readonly database: string;
  readonly host: string;
  /** 0 elige un puerto libre. */
  readonly port: number;
}

/** Suerte de un intento. Depende solo de semilla, clave y número de intento de esa clave. */
export interface Draw {
  readonly latencyMs: number;
  readonly fails: boolean;
}

/** Lo que pasa en los boxes. En un hospital, el sistema de camas ya lo sabría. */
export interface BoxUse {
  /** Box de cada persona en atención. Un nombre se repite si lo comparten. */
  readonly occupied: readonly string[];
  /** Claves cuyo box ya no espera a nadie. */
  readonly released: readonly string[];
}

/** `startSimulator(options): Promise<RunningSimulator>` en src/simulator/server.ts. */
export interface RunningSimulator {
  /** Por ejemplo `http://127.0.0.1:53124`, sin barra final. */
  readonly url: string;
  /** Control de la demostración, fuera del contrato HTTP. Crear un espacio que existe no hace nada. */
  createSpace(id: string, seed: number): void;
  removeSpace(id: string): void;
  /**
   * Caído: no asigna nada y responde 503. En `/asignar`, tras la latencia del intento. Se decide al
   * recibir la solicitud: una anterior a la caída ya tiene su box y lo informa. No sobrevive a un
   * reinicio.
   */
  setDown(id: string, down: boolean): void;
  isDown(id: string): boolean;
  /**
   * Vale para las claves que reserven desde ahora: las demás conservan su box. No sobrevive a un
   * reinicio.
   */
  setBoxUse(id: string, use: BoxUse): void;
  close(): Promise<void>;
}
