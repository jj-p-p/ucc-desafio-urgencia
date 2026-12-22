import { useEffect } from 'react';
import type { Board, BoxView, CareRow, QueueRow } from '../../../src/contract.ts';
import { insideOf, Minutes } from '../components/BoxTiles.tsx';
import { Button } from '../components/Button.tsx';
import { EndedCard } from '../components/EndedCard.tsx';
import { Icon } from '../components/Icon.tsx';
import { CategoryBadge, PatientCode, Sentence } from '../components/pieces.tsx';
import { StepButton } from '../components/QueueTable.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { Refusal } from '../components/Refusal.tsx';
import { MissingStepContent } from '../components/Unclear.tsx';
import { TITLE_ID } from '../hooks.ts';
import { actionOf, type Done, type RowContext } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function Inside({ care, before }: { care: CareRow; before: boolean }) {
  const { open, stale, ended, leaveNow } = useTurn();
  const { paciente_id, categoria_triage } = care;
  return (
    <li className="inside" data-row={paciente_id}>
      <span className="who">
        <PatientCode id={paciente_id} />
        <CategoryBadge category={categoria_triage} small />
        <Minutes care={care} {...(before && { asked: true })} />
      </span>
      {!ended && (
        <Button
          kind="discharge"
          off={stale}
          aria-label={`${T.OUT.alta}, ${paciente_id}`}
          onClick={() => leaveNow(care, 'alta')}
        >
          <Icon name="exit" />
          {T.OUT.alta}
        </Button>
      )}
      <Button
        kind="icon"
        aria-label={T.MORE_OF(paciente_id)}
        aria-haspopup="dialog"
        onClick={() => open({ tipo: 'persona', paciente: paciente_id })}
      >
        <Icon name="more" />
      </Button>
    </li>
  );
}

/** Whoever just came in or left this box, while it can be taken back. */
function JustDone({ done }: { done: Done }) {
  const { undo, stale } = useTurn();
  const { paciente, box, tipo, event } = done;
  return (
    <li className="inside gone" data-row={paciente}>
      <Sentence>
        {tipo === 'salida' ? T.WENT_OUT(paciente) : `${paciente} ${T.WENT(box).toLowerCase()}`}
      </Sentence>
      {event && (
        <Button off={stale} aria-label={`${T.UNDO}, ${paciente}`} onClick={() => undo(done)}>
          {T.UNDO}
        </Button>
      )}
    </li>
  );
}

interface BoxCardProps {
  view: BoxView;
  board: Board;
  context: RowContext;
}

function BoxCard({ view, board, context }: BoxCardProps) {
  const { isNewBox, done } = useTurn();
  const { box, asignado_a, paso_por_registrar } = view;
  // Whoever just went in is already listed inside, with their own way out.
  const left = done.filter((gone) => gone.tipo === 'salida' && same(gone.box, box));
  const inside = insideOf(board, box);
  const [first] = asignado_a.flatMap((code): QueueRow[] =>
    board.cola.filter(({ paciente_id }) => paciente_id === code),
  );
  const vacant = inside.length === 0 && !paso_por_registrar;
  const step = first && actionOf(first, context);
  const id = `ficha-${box}`;
  return (
    <section
      className={vacant ? 'panel box vacant' : 'panel box'}
      data-card={box}
      data-ask={
        inside.length > 1 || inside.some(({ salida }) => salida !== 'en_plazo') || undefined
      }
      aria-labelledby={id}
    >
      <header>
        <h3 id={id}>{box}</h3>
        {vacant && <span className="empty-box">{T.BOX.empty}</span>}
        {inside.length > 1 && <span className="pending">{T.BOX.owed(inside.length - 1)}</span>}
      </header>
      <ul className="scroll" data-rows>
        {left.map((gone) => (
          <JustDone key={`${gone.paciente}:${gone.at}`} done={gone} />
        ))}
        {paso_por_registrar && (
          <li className="unclear owed">
            <MissingStepContent view={view} />
          </li>
        )}
        {inside.map((care, index) => (
          <Inside key={care.paciente_id} care={care} before={index > 0} />
        ))}
      </ul>
      {first && step && (
        <footer className="receive">
          <span>
            {isNewBox(`${first.paciente_id}:${box}`) && <b className="new">{T.NEW} </b>}
            {T.BOX.waits} <PatientCode id={first.paciente_id} />{' '}
            <CategoryBadge category={first.categoria_triage} small />
          </span>
          <StepButton
            row={first}
            step={step.tipo === 'mover' ? { ...step, text: T.BOX.go } : step}
          />
        </footer>
      )}
    </section>
  );
}

export function BoxesView() {
  const { board, ended, refused, refuse } = useTurn();
  // Never held: a box that somebody left must not offer to let them out again.
  const context = { board, ended, refused };
  // Somebody else's refusal is not said here.
  useEffect(() => refuse(null), [refuse]);
  return (
    <main className="body v-boxes">
      <h2 id={TITLE_ID} tabIndex={-1} className="visually-hidden">
        {T.IN_CARE}
      </h2>
      {ended && <EndedCard className="wide" pastFact={false} />}
      {board.boxes.map((view) => (
        <BoxCard key={view.box} view={view} board={board} context={context} />
      ))}
      <footer className="box-foot">
        <Refusal />
        <span className="done-slot" role="status">
          <ReceiptLine />
        </span>
        <span className="muted when-idle">{T.CF4}</span>
      </footer>
    </main>
  );
}
