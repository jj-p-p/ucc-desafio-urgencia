import type { Board, TriageSummary } from '../../../src/contract.ts';
import { durationLabel, shortDurationLabel } from '../lib/format.ts';
import type { Filter } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { useUpToDate } from './NowCard.tsx';
import { CategoryBadge } from './pieces.tsx';

const goalText = ({ categoria, objetivo_min }: TriageSummary) =>
  categoria === 1 ? 'ya' : `${objetivo_min} min`;

function useCategories(board: Board) {
  const rowOf = (code: string | null) =>
    board.cola.find(({ paciente_id }) => paciente_id === code) ?? null;
  return board.resumen.por_triage.map((group) => ({
    ...group,
    worst: rowOf(group.mas_excedida),
    next: rowOf(group.proxima_a_exceder),
  }));
}

export function SaturationText() {
  const { list } = useTurn();
  const { esperando_c3, umbral, sobre_umbral } = list.resumen.saturacion;
  const calm = useUpToDate(T.TX6, false);
  return sobre_umbral ? (
    <span className="pending">{T.TX5(esperando_c3, umbral)}</span>
  ) : (
    <span>{calm}</span>
  );
}

interface WaitTimesProps {
  filter: Filter;
  onFilter: (filter: Filter) => void;
}

/** Everything R3 and R5 ask for, always with the same five rows. */
export function WaitTimes({ filter, onFilter }: WaitTimesProps) {
  const { list, listPending } = useTurn();
  const none = useUpToDate(T.ET21_NONE, false);
  const over = listPending.excedidos.personas.length;
  return (
    <section className="panel tiempos" aria-labelledby="tiempos">
      <header>
        <h3 id="tiempos">{T.WAIT_TIMES_TITLE}</h3>
        <Button
          className="filter"
          aria-pressed={filter === 'excedidas'}
          aria-label={T.ET20(over, list.cola.length)}
          onClick={() => onFilter(filter === 'excedidas' ? 'toda' : 'excedidas')}
        >
          {over} de {list.cola.length}
          <span className="xl">excedidas</span>
        </Button>
      </header>
      <ul>
        {useCategories(list).map((group) => (
          <li key={group.categoria}>
            <span>
              <CategoryBadge category={group.categoria} />
              {goalText(group)}
            </span>
            <b>
              {group.excedidos} de {group.esperando}
              <span className="visually-hidden"> excedidas</span>
            </b>
            <p>
              <span className="label">
                {T.ET21}
                {group.worst && `, lugar ${group.worst.posicion}`}
              </span>
              {group.worst ? (
                <b className="bad">
                  {group.worst.paciente_id} +{durationLabel(group.worst.excedido_min)}
                </b>
              ) : (
                <span>{none}</span>
              )}
              {group.categoria !== 1 && (
                <>
                  <span className="label">{T.ET22}</span>
                  {group.next ? (
                    <b>
                      {T.ET22_ONE(
                        group.next.paciente_id,
                        group.next.objetivo_min - group.next.espera_min,
                      )}
                    </b>
                  ) : (
                    <span>{T.ET22_NONE}</span>
                  )}
                </>
              )}
            </p>
          </li>
        ))}
      </ul>
      <footer>
        <SaturationText />
      </footer>
    </section>
  );
}

/** On a phone, one chip per category: how many are over and by how much. Each one filters. */
export function CategoryChips({ filter, onFilter }: WaitTimesProps) {
  const { list } = useTurn();
  return (
    <ul className="chips">
      {useCategories(list).map(({ categoria, excedidos, esperando, worst }) => (
        <li key={categoria}>
          <button
            type="button"
            aria-pressed={filter === categoria}
            onClick={() => onFilter(filter === categoria ? 'toda' : categoria)}
          >
            <CategoryBadge category={categoria} small />
            <b>
              {excedidos} de {esperando}
              <span className="visually-hidden"> excedidas</span>
            </b>
            {worst ? (
              <span className="bad">+{shortDurationLabel(worst.excedido_min)}</span>
            ) : (
              <span className="muted">nadie</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
