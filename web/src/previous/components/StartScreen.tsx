import { type SubmitEvent, useId, useState } from 'react';
import type { CreateTurnRequest } from '../../../../src/contract.ts';
import { toLocalDateTime } from '../../lib/format.ts';
import { useAction } from '../hooks.ts';
import { CategoryBadge, ErrorState, StatusTag } from './pieces.tsx';

interface StartScreenProps {
  /** El turno que se mostraba ya no existe. */
  expired: boolean;
  onCreate: (request: CreateTurnRequest) => Promise<unknown>;
  /** Si hay un turno abierto, permite volver a él. */
  onBack?: (() => void) | undefined;
}

/** Las señales del tablero, con las mismas piezas que después las muestran. */
function Legend() {
  return (
    <section className="legend" aria-labelledby="leyenda">
      <h3 id="leyenda">Qué vas a ver</h3>
      <dl>
        <div>
          <dt>
            <CategoryBadge category={2} /> Quién sigue
          </dt>
          <dd>
            La primera persona de la cola. Manda la categoría, de C1 a C5, y luego la espera desde
            el triage.
          </dd>
        </div>
        <div>
          <dt>
            <StatusTag tone="danger" icon="clock">
              Excedido por 31 min
            </StatusTag>
          </dt>
          <dd>Pasó el tiempo objetivo de su categoría. Todas juntas, debajo de quien sigue.</dd>
        </div>
        <div>
          <dt>
            <StatusTag tone="brand" icon="arrowUp">
              Escalada de C4 a C3
            </StatusTag>
          </dt>
          <dd>Esperó más del doble de su objetivo y subió una categoría, una sola vez.</dd>
        </div>
        <div>
          <dt>
            <StatusTag tone="warning" icon="hourglass">
              Pendiente de box
            </StatusTag>
          </dt>
          <dd>
            El sistema de camas no respondió. Mantiene su lugar en la cola y seguimos intentando.
          </dd>
        </div>
      </dl>
    </section>
  );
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
      {onBack && (
        <button type="button" className="button" onClick={onBack}>
          Volver al turno abierto
        </button>
      )}
      {error && <ErrorState message={error} />}
      <div className="start-options">
        <section>
          <h3>Jornada de ejemplo</h3>
          <p>
            Un día completo con datos ficticios, desde las 06:00. Parte en pausa: elige el ritmo y
            reprodúcelo, o ve directo a las 11:05 o a las 12:00.
          </p>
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
      <Legend />
    </main>
  );
}
