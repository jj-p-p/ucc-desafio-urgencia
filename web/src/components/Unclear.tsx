import { useState } from 'react';
import type { BoxView, UnresolvedRow } from '../../../src/contract.ts';
import { clockTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { type UnclearStep, unclearSteps } from '../lib/unclear.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Sentence } from './pieces.tsx';

/** What to do about a row, wherever it is shown: the view, the panel. */
function useUnclear(row: UnresolvedRow) {
  const { api, board, open, tell, extend } = useTurn();
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const { paciente_id } = row;
  const id = board.turno.turno_id;

  async function act(step: UnclearStep) {
    setFailure(null);
    if ('dialog' in step) return open(step.dialog);
    if ('extiende' in step) {
      const { ok, message } = await extend();
      return ok ? tell({ text: message }) : setFailure(message);
    }
    if ('aclara' in step) {
      const result = await send(
        () => api.clarify(id, paciente_id, { eventos: [...step.aclara] }),
        null,
        paciente_id,
      );
      if (!result) return;
      return result.ok ? tell({ text: T.CLARIFIED(paciente_id) }) : setFailure(result.message);
    }
    const result = await send(
      () => api.arrival(id, paciente_id, { hora: step.llegada }),
      T.FACT.llegada,
      paciente_id,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: T.RC9(T.FACT.llegada, paciente_id, clockTime(step.llegada)) });
  }
  return { busy, failure, act };
}

const Failed = ({ text }: { text: string | null }) =>
  text && (
    <p className="err" role="alert">
      <Sentence>{text}</Sentence>
    </p>
  );

interface UnclearProps {
  row: UnresolvedRow;
  /** Its code opens the panel, unless this is the panel. */
  code?: boolean;
}

export function UnclearContent({ row, code }: UnclearProps) {
  const { board, open, stale } = useTurn();
  const { busy, failure, act } = useUnclear(row);
  const { paciente_id } = row;
  const [before, ...after] = row.mensaje.split(paciente_id);
  return (
    <>
      <p>
        {code && after.length > 0 ? (
          <>
            <Sentence>{before ?? ''}</Sentence>
            <button
              type="button"
              className="patient in-text"
              aria-haspopup="dialog"
              data-code={paciente_id}
              onClick={() => open({ tipo: 'persona', paciente: paciente_id })}
            >
              {paciente_id}
            </button>
            <Sentence>{after.join(paciente_id)}</Sentence>
          </>
        ) : (
          <Sentence>{row.mensaje}</Sentence>
        )}
      </p>
      <Failed text={failure} />
      <div className="actions">
        {unclearSteps(row, board).map((step, index) => (
          <Button
            key={step.text}
            kind={index === 0 ? undefined : 'link'}
            off={busy || stale}
            aria-label={`${step.text}, ${paciente_id}`}
            onClick={() => void act(step)}
          >
            {step.text}
          </Button>
        ))}
      </div>
    </>
  );
}

/** Somebody entered a box and nobody said who. */
export function MissingStepContent({ view }: { view: BoxView }) {
  const { api, board, open, tell, stale } = useTurn();
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const step = view.paso_por_registrar;
  if (!step) return null;
  const { paciente_id, hora, evento } = step;

  async function nobody() {
    setFailure(null);
    const result = await send(
      () => api.clarify(board.turno.turno_id, paciente_id, { eventos: [evento] }),
      null,
      paciente_id,
    );
    if (!result) return;
    if (result.ok) tell({ text: T.NOBODY_ENTERED(view.box) });
    else setFailure(result.message);
  }

  return (
    <>
      <p>
        <Sentence>{T.AC11(view.box, clockTime(hora), paciente_id)}</Sentence>
      </p>
      <Failed text={failure} />
      <div className="actions">
        <Button
          off={busy || stale}
          aria-label={`${T.BD.whoEntered}, ${view.box}`}
          onClick={() => open({ tipo: 'hecho', draft: { hecho: 'atencion', box: view.box, hora } })}
        >
          {T.BD.whoEntered}
        </Button>
        <Button
          kind="link"
          off={busy || stale}
          aria-label={`${T.BD.nobodyEntered}, ${view.box}`}
          onClick={nobody}
        >
          {T.BD.nobodyEntered}
        </Button>
      </div>
    </>
  );
}
