import type { BedGateway } from './application/ports.ts';
import { createBedConnector } from './beds/connector.ts';
import { createHttpTransport } from './beds/http-transport.ts';
import type { BedConnector, BedConnectorOptions } from './beds/types.ts';
import type { PatientMovements } from './patient-movements.ts';
import type { RunningSimulator } from './simulator/types.ts';

export type BedGatewayOptions = Omit<BedConnectorOptions, 'transport'> & {
  readonly simulator: RunningSimulator;
  readonly movements: Pick<PatientMovements, 'deliver' | 'forget'>;
};

/** Cada turno tiene su espacio en el simulador, con el mismo identificador, y su conector. */
export function createBedGateway({
  simulator,
  movements,
  ...options
}: BedGatewayOptions): BedGateway {
  const turns = new Map<string, { connector: BedConnector; closed: AbortController }>();

  return {
    timeScale: options.timeScale,
    open(turnId, seed) {
      const existing = turns.get(turnId);
      if (existing) return existing.connector;

      simulator.createSpace(turnId, seed);
      movements.deliver(turnId);
      const closed = new AbortController();
      const { requestBox, lookup } = createBedConnector({
        ...options,
        transport: createHttpTransport(`${simulator.url}/espacios/${encodeURIComponent(turnId)}`),
      });
      // Cerrar el turno corta también lo que esté en curso.
      const until = (signal: AbortSignal) => AbortSignal.any([signal, closed.signal]);
      const connector: BedConnector = {
        requestBox: (request, observer, signal) => requestBox(request, observer, until(signal)),
        lookup: (key, signal) => lookup(key, until(signal)),
      };
      turns.set(turnId, { connector, closed });
      return connector;
    },
    close(turnId) {
      turns.get(turnId)?.closed.abort();
      turns.delete(turnId);
      simulator.removeSpace(turnId);
      movements.forget(turnId);
    },
    setDown(turnId, down) {
      simulator.setDown(turnId, down);
      // Al volver recibe lo que ocurrió mientras estaba caído.
      movements.deliver(turnId);
    },
    isDown: (turnId) => simulator.isDown(turnId),
  };
}
