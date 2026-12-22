import { useState } from 'react';
import type { QueueRow } from '../../../src/contract.ts';
import { CategoryBadge, PatientButton } from './pieces.tsx';

/** En escritorio son tres líneas. En la jornada de ejemplo llegan a ser 40 personas. */
const SHOWN = 12;

interface ExceededListProps {
  queue: readonly QueueRow[];
  /** En la pantalla de sala solo se mira. */
  readOnly?: boolean;
  onOpen: (patientId: string) => void;
}

/** A quién se le pasó el tiempo, en el orden de la cola y sin tener que recorrerla. */
export function ExceededList({ queue, readOnly, onOpen }: ExceededListProps) {
  const [open, setOpen] = useState(false);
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
          (readOnly ? (
            <p>y {hidden} más en la cola</p>
          ) : (
            <button
              type="button"
              className="button button-quiet"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Ver menos' : `Ver los ${exceeded.length}`}
            </button>
          ))}
      </div>
      {exceeded.length === 0 ? (
        <p>Nadie ha pasado su tiempo objetivo.</p>
      ) : (
        <ul>
          {(open ? exceeded : exceeded.slice(0, SHOWN)).map((row) => (
            <li key={row.paciente_id}>
              <CategoryBadge category={row.categoria_efectiva} />
              <PatientButton id={row.paciente_id} onOpen={onOpen} />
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
