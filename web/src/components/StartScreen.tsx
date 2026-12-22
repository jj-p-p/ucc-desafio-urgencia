import { type SubmitEvent, useId, useState } from 'react';
import type { CreateTurnRequest } from '../../../src/contract.ts';
import { useAction } from '../hooks.ts';
import { toLocalDateTime } from '../lib/format.ts';
import { ErrorState } from './pieces.tsx';

interface StartScreenProps {
  /** El turno que se mostraba ya no existe. */
  expired: boolean;
  onCreate: (request: CreateTurnRequest) => Promise<unknown>;
  /** Si hay un turno abierto, permite volver a él. */
  onBack?: (() => void) | undefined;
}

export function StartScreen({ expired, onCreate, onBack }: StartScreenProps) {
  const { busy, error, run } = useAction();
  const [startsAt, setStartsAt] = useState(() => toLocalDateTime(new Date()));
  const [seed, setSeed] = useState('');
  const ids = useId();

  function create(request: CreateTurnRequest) {
    if (busy) return;
    void run(() => onCreate(seed === '' ? request : { ...request, semilla: Number(seed) }));
  }

  function createEmpty(event: SubmitEvent) {
    event.preventDefault();
    create({ datos: 'vacio', inicio: startsAt });
  }

  return (
    <main className="start" id="inicio">
      {expired && (
        <div className="notice" data-tone="warning" role="status">
          <p>
            <strong>Ese turno ya no existe.</strong> Un turno se elimina cuando pasa dos horas sin
            uso. Abre otro para seguir.
          </p>
        </div>
      )}
      <h2 id="titulo-inicio" tabIndex={-1}>
        Quién sigue y a quién se le pasó el tiempo
      </h2>
      <p>Abre un turno para ver su cola. Cada turno es independiente de los demás.</p>
      {error && <ErrorState message={error} />}
      <div className="start-options">
        <section>
          <h3>Jornada de ejemplo</h3>
          <p>Un día completo con datos ficticios. Parte en pausa y tú eliges el ritmo.</p>
          <button
            type="button"
            className="button button-primary"
            aria-disabled={busy}
            onClick={() => create({ datos: 'oficial' })}
          >
            {busy ? 'Abriendo' : 'Abrir la jornada'}
          </button>
        </section>
        <form onSubmit={createEmpty}>
          <h3>Turno vacío</h3>
          <p>Espera eventos de otro sistema y avanza un minuto por minuto.</p>
          <label className="field" htmlFor={`${ids}-inicio`}>
            <span>Inicio del turno</span>
            <input
              id={`${ids}-inicio`}
              type="datetime-local"
              required
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          </label>
          <button type="submit" className="button" aria-disabled={busy}>
            Abrir turno vacío
          </button>
        </form>
      </div>
      <details>
        <summary>Repetir las mismas fallas del sistema de camas</summary>
        <label className="field" htmlFor={`${ids}-semilla`}>
          <span>Semilla, opcional</span>
          <input
            id={`${ids}-semilla`}
            type="number"
            min="0"
            step="1"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
          />
        </label>
      </details>
      {onBack && (
        <button type="button" className="button" onClick={onBack}>
          Volver al turno abierto
        </button>
      )}
    </main>
  );
}
