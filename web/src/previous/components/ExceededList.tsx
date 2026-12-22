import { useState } from 'react';
import type { QueueRow } from '../../../../src/contract.ts';
import { CategoryBadge, type OpenPatient, PatientCode } from './pieces.tsx';

/** En escritorio son tres líneas. En la jornada de ejemplo llegan a ser 40 personas. */
const SHOWN = 12;

interface ExceededListProps {
  queue: readonly QueueRow[];
  onOpen: OpenPatient;
}

/** A quién se le pasó el tiempo, en el orden de la cola y sin tener que recorrerla. */
export function ExceededList({ queue, onOpen }: ExceededListProps) {
  const [expanded, setExpanded] = useState(false);
  // En sala no hay con qué cerrarla, aunque se haya abierto antes de cambiar de vista.
  const open = expanded && onOpen !== undefined;
  const exceeded = queue.filter((row) => row.excedido_min > 0);
  const hidden = exceeded.length - SHOWN;
  if (queue.length === 0) return null;

  return (
    <section className="exceeded" aria-labelledby="excedidos">
      <div className="exceeded-head">
        <h2 id="excedidos" tabIndex={-1}>
          <span className="lead-label">Excedidos</span>{' '}
          <span className="exceeded-count" data-any={exceeded.length > 0}>
            {exceeded.length}
          </span>
        </h2>
        {hidden > 0 &&
          (onOpen ? (
            <button
              type="button"
              className="button button-quiet"
              aria-expanded={open}
              onClick={() => setExpanded(!open)}
            >
              {open ? 'Ver menos' : `Ver los ${exceeded.length}`}
            </button>
          ) : (
            <p>y {hidden} más en la cola</p>
          ))}
      </div>
      {exceeded.length === 0 ? (
        <p>Nadie ha pasado su tiempo objetivo.</p>
      ) : (
        <ul>
          {(open ? exceeded : exceeded.slice(0, SHOWN)).map((row) => (
            <li key={row.paciente_id}>
              <CategoryBadge category={row.categoria_efectiva} />
              <PatientCode id={row.paciente_id} onOpen={onOpen} />
              <span>
                <span className="visually-hidden">excedido por </span>
                <span aria-hidden="true">+</span>
                {row.excedido_min} min
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
