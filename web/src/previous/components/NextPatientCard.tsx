import type { QueueRow } from '../../../../src/contract.ts';
import { AssignAction } from './AssignAction.tsx';
import {
  BoxStatus,
  boxStatus,
  CategoryBadge,
  type OpenPatient,
  PatientCode,
  WaitStatus,
} from './pieces.tsx';

interface NextPatientCardProps {
  queue: readonly QueueRow[];
  /** La primera persona a la que nadie ha pedido box, según el servidor. */
  nextWithoutBox: string | null;
  onOpen: OpenPatient;
  /** Falta en la pantalla de sala, igual que `onOpen`. */
  onRequest: ((patientId: string) => Promise<unknown>) | undefined;
}

export function NextPatientCard(props: NextPatientCardProps) {
  const { queue, nextWithoutBox, onOpen, onRequest } = props;
  const [first] = queue;
  if (!first) return null;
  const pending =
    nextWithoutBox === first.paciente_id
      ? undefined
      : queue.find((row) => row.paciente_id === nextWithoutBox);
  const assignment = first.asignacion;

  return (
    <section className="next" aria-labelledby="sigue">
      <div className="next-main">
        <h2 id="sigue" tabIndex={-1}>
          <span className="lead-label">Sigue</span>{' '}
          <span className="next-patient">
            <PatientCode id={first.paciente_id} onOpen={onOpen} />
            <CategoryBadge category={first.categoria_efectiva} />
          </span>
        </h2>
        <div className="next-facts">
          <p>
            Espera <strong>{first.espera_min} min</strong>; objetivo {first.objetivo_min}.
          </p>
          <WaitStatus row={first} />
        </div>
        {onRequest ? (
          <AssignAction
            key={first.paciente_id}
            patientId={first.paciente_id}
            assignment={assignment}
            // Con el box ya pedido se reintenta solo: lo próximo es pedir el que falta.
            emphasis={boxStatus(assignment) === null ? 'primary' : undefined}
            onRequest={onRequest}
          />
        ) : (
          <BoxStatus assignment={assignment} />
        )}
      </div>
      {assignment && assignment.pendiente_desde !== null && (
        <p className="next-note">
          Sin respuesta del sistema de camas. {first.paciente_id} mantiene su lugar en la cola y
          seguimos intentando.
        </p>
      )}
      {pending && (
        <div className="next-pending">
          <p>
            Falta pedir box para <PatientCode id={pending.paciente_id} onOpen={onOpen} />, C
            {pending.categoria_efectiva}.
          </p>
          {onRequest && (
            <AssignAction
              key={pending.paciente_id}
              patientId={pending.paciente_id}
              assignment={pending.asignacion}
              emphasis="primary"
              onRequest={onRequest}
            />
          )}
        </div>
      )}
    </section>
  );
}
