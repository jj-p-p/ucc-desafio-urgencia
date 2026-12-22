import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Weighed } from './pieces.tsx';

/** The buttons of an ended turn. «Extender 12 horas» is the only filled one. */
export function EndedActions({ pastFact = true }: { pastFact?: boolean }) {
  const { board, extendHere, newTurn, open, stale } = useTurn();
  return (
    <div className="ended-do">
      <Button
        kind="primary"
        off={stale}
        data-main=""
        aria-label={T.EXTEND_NAME(board.reloj.fin)}
        onClick={() => void extendHere()}
      >
        {T.BD.extend}
      </Button>
      <Button onClick={newTurn}>{T.BD.newTurn}</Button>
      {pastFact && (
        <Button kind="link" off={stale} onClick={() => open({ tipo: 'hecho', draft: {} })}>
          {T.BD.pastFact}
        </Button>
      )}
    </div>
  );
}

interface EndedCardProps {
  className?: string;
  /** Off where each row already offers «Registrar con hora»: the text needs the room. */
  pastFact?: boolean;
}

/** Takes the place the card of each view already has: nothing changes size when a turn ends. */
export function EndedCard({ className = '', pastFact = true }: EndedCardProps) {
  const { board } = useTurn();
  return (
    <section className={`now ended ${className}`} aria-label="Turno terminado">
      <div className="ended-text">
        <p>
          <Weighed text={T.TE1(board.reloj.fin)} />
        </p>
      </div>
      <EndedActions pastFact={pastFact} />
    </section>
  );
}
