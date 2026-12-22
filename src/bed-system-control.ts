import { requestJson } from './beds/http-transport.ts';
import type { Movement } from './simulator/types.ts';

/**
 * Lo que la demostración le dice al sistema de camas simulado, por HTTP y fuera del contrato
 * oficial: que existe un turno, si está caído, y los movimientos de pacientes que en un hospital
 * enviaría el sistema de admisión. Todas rechazan la promesa si no responde.
 */
export interface BedSystemControl {
  /** Crea el espacio del turno si no existe. Devuelve la secuencia del último movimiento recibido. */
  openSpace(id: string, space: { seed: number; isDown: boolean }): Promise<number>;
  /** Repetir un movimiento no hace nada. Devuelve la secuencia del último recibido. */
  hear(id: string, movements: readonly Movement[]): Promise<number>;
  /** Eliminar uno que no existe no hace nada. */
  removeSpace(id: string): Promise<void>;
}

/** Más que cualquier respuesta sana de la red interna: estas órdenes no simulan demora. */
const TIMEOUT_MS = 3_000;

/** `baseUrl` va sin barra final. */
export function createBedSystemControl(baseUrl: string): BedSystemControl {
  const spaceUrl = (id: string) => `${baseUrl}/espacios/${encodeURIComponent(id)}`;

  async function order(method: string, url: string, body?: object): Promise<unknown> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const reply = await requestJson(method, url, signal, body && JSON.stringify(body));
    if (reply.status < 200 || reply.status > 299) throw new Error(`Respondió ${reply.status}.`);
    return reply.body;
  }

  function lastHeard(body: unknown): number {
    const { ultimo_movimiento: last } = Object(body);
    if (!Number.isSafeInteger(last)) throw new Error('Respondió algo que no se entiende.');
    return last;
  }

  return {
    openSpace: async (id, { seed, isDown }) =>
      lastHeard(await order('PUT', spaceUrl(id), { semilla: seed, caido: isDown })),
    hear: async (id, movements) =>
      lastHeard(await order('POST', `${spaceUrl(id)}/movimientos`, { movimientos: movements })),
    removeSpace: async (id) => void (await order('DELETE', spaceUrl(id))),
  };
}
