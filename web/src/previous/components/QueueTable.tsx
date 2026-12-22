import type { AlertView, QueueRow } from '../../../../src/contract.ts';
import { levelsByPatient } from '../lib/alerts.ts';
import { AssignAction } from './AssignAction.tsx';
import {
  BoxStatus,
  CategoryBadge,
  type OpenPatient,
  PatientCode,
  WaitStatus,
  WaitTime,
} from './pieces.tsx';

interface QueueTableProps {
  queue: readonly QueueRow[];
  alerts: readonly AlertView[];
  onOpen: OpenPatient;
  /** Falta en la pantalla de sala, igual que `onOpen`. */
  onRequest: ((patientId: string) => Promise<unknown>) | undefined;
}

/** Muestra la cola tal como llega: el orden y los niveles los decide el servidor. */
export function QueueTable({ queue, alerts, onOpen, onRequest }: QueueTableProps) {
  const levels = levelsByPatient(alerts);
  return (
    <table className="queue" aria-labelledby="cola">
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">Posición</span>
          </th>
          <th scope="col">Paciente</th>
          <th scope="col">Categoría</th>
          <th scope="col">Espera</th>
          <th scope="col">Estado</th>
          <th scope="col">Box</th>
        </tr>
      </thead>
      <tbody>
        {queue.map((row) => (
          <tr
            key={row.paciente_id}
            tabIndex={-1}
            data-level={levels.get(row.paciente_id)}
            data-exceeded={row.excedido_min > 0}
          >
            <td className="cell-position">{row.posicion}</td>
            <th scope="row" className="cell-patient">
              <PatientCode id={row.paciente_id} onOpen={onOpen} />
            </th>
            <td className="cell-category">
              <CategoryBadge category={row.categoria_efectiva} />
            </td>
            <td className="cell-wait">
              <WaitTime row={row} />
            </td>
            <td className="cell-status">
              <WaitStatus row={row} />
            </td>
            <td className="cell-box">
              {onRequest ? (
                <AssignAction
                  patientId={row.paciente_id}
                  assignment={row.asignacion}
                  emphasis="quiet"
                  onRequest={onRequest}
                />
              ) : (
                <BoxStatus assignment={row.asignacion} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
