import type { Board, TriageSummary } from '../../../src/contract.ts';
import type { Filter } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { CategoryBadge } from './pieces.tsx';

const rowOf = (board: Board, code: string | null) =>
  board.cola.find(({ paciente_id }) => paciente_id === code) ?? null;

/** What a category asks for and who comes next, once it is chosen. */
export function categoryDetail(board: Board, group: TriageSummary): string {
  const next = rowOf(board, group.proxima_a_exceder);
  const goal = T.GOAL(group.categoria, group.objetivo_min);
  return next
    ? `${goal} ${T.ET22} ${T.ET22_ONE(next.paciente_id, next.objetivo_min - next.espera_min)}.`
    : goal;
}

interface WaitTimesProps {
  filter: Filter;
  onFilter: (filter: Filter) => void;
}

/** How many are late in each triage category. Each one filters the queue. */
export function WaitTimes({ filter, onFilter }: WaitTimesProps) {
  const { board } = useTurn();
  const { por_triage, saturacion } = board.resumen;
  return (
    <ul className="chips" aria-label={T.LATE_TITLE}>
      {por_triage.map(({ categoria, excedidos, esperando }) => {
        const crowded = categoria === 3 && saturacion.sobre_umbral;
        return (
          <li key={categoria}>
            <Button
              kind="bare"
              aria-pressed={filter === categoria}
              data-tone={crowded ? 'warning' : undefined}
              onClick={() => onFilter(filter === categoria ? 'toda' : categoria)}
            >
              <CategoryBadge category={categoria} small />
              <b className={excedidos > 0 ? 'bad' : 'muted'}>
                {excedidos} de {esperando}
                <span className="visually-hidden"> atrasadas</span>
              </b>
              {crowded && <span>{T.CROWDED}</span>}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
