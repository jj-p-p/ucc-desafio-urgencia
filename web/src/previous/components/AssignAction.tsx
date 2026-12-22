import { useEffect, useRef, useState } from 'react';
import type { AssignmentView } from '../../../../src/contract.ts';
import { useAction } from '../hooks.ts';
import { BoxStatus, boxStatus } from './pieces.tsx';

/** Texto del botón según la solicitud, o null si no hay nada que pedir. */
export function requestLabel(assignment: AssignmentView | null): string | null {
  if (boxStatus(assignment) === null) return 'Pedir box';
  const stopped =
    assignment?.estado === 'pendiente_de_box' || assignment?.estado === 'requiere_revision';
  return stopped ? 'Reintentar' : null;
}

interface AssignActionProps {
  patientId: string;
  assignment: AssignmentView | null;
  /** Principal, para la próxima acción; discreto, donde se repite en cada fila. */
  emphasis?: 'primary' | 'quiet' | undefined;
  onRequest: (patientId: string) => Promise<unknown>;
}

export function AssignAction({ patientId, assignment, emphasis, onRequest }: AssignActionProps) {
  const { busy, error, run } = useAction();
  /** El servicio aceptó, pero el tablero que lo muestra todavía no llega. */
  const [accepted, setAccepted] = useState(false);
  const asked = useRef(false);
  const container = useRef<HTMLDivElement>(null);
  /** React no avisa la pérdida de foco de lo que él mismo quita: sigue en verdadero. */
  const buttonFocused = useRef(false);
  const label = requestLabel(assignment);
  const waiting = busy || accepted;

  // Solo depende de la asignación: cada tablero trae una nueva y con ella termina la espera.
  useEffect(() => {
    setAccepted(false);
    if (label !== null) return;
    asked.current = false;
    // El botón que tenía el foco desapareció, por la solicitud o por un reintento de fondo.
    if (buttonFocused.current && document.activeElement === document.body) {
      container.current?.focus();
    }
    buttonFocused.current = false;
  }, [assignment]);

  async function request() {
    if (waiting) return;
    asked.current = true;
    // Si el tablero llegó antes que esta respuesta, el botón ya no está y no hay nada que esperar.
    if (await run(() => onRequest(patientId))) setAccepted(asked.current);
    else asked.current = false;
  }

  return (
    <div className="assign" ref={container} tabIndex={-1}>
      <BoxStatus assignment={assignment} />
      {label && (
        <button
          type="button"
          className={emphasis ? `button button-${emphasis}` : 'button'}
          aria-disabled={waiting}
          onClick={request}
          onFocus={() => {
            buttonFocused.current = true;
          }}
          onBlur={() => {
            buttonFocused.current = false;
          }}
        >
          {waiting ? 'Pidiendo' : label}
          <span className="visually-hidden"> para {patientId}</span>
        </button>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
