import { useEffect, useRef } from 'react';
import type { Board, BoxView, CareRow, QueueRow } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { EndedCard } from '../components/EndedCard.tsx';
import { HeldNotice } from '../components/HeldNotice.tsx';
import { Icon } from '../components/Icon.tsx';
import { HalfView, MissingStep, useUpToDate } from '../components/NowCard.tsx';
import { CategoryBadge, EmptyState, PatientCode, Sentence } from '../components/pieces.tsx';
import { MainAction, SecondAction } from '../components/QueueTable.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { MissingStepContent } from '../components/Unclear.tsx';
import { TITLE_ID, useNarrow } from '../hooks.ts';
import { durationLabel, shortDurationLabel } from '../lib/format.ts';
import { nowModel, type RowContext } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { openQueueWith } from './QueueView.tsx';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function Inside({ care }: { care: CareRow }) {
  const { open, stale, ended } = useTurn();
  const { paciente_id, categoria_triage, minutos, evento_anulable } = care;
  const long = durationLabel(minutos);
  const short = shortDurationLabel(minutos);
  const exit = ended ? T.BD.pastFact : T.BD.discharge;
  return (
    <li className="inside" data-row={paciente_id}>
      <span>
        <PatientCode id={paciente_id} />
        <span className="under muted">
          <CategoryBadge category={categoria_triage} small />
          <span>
            {short}
            {long !== short && <span className="min"> min</span>}
          </span>
        </span>
      </span>
      {evento_anulable ? (
        <button
          type="button"
          className="fix"
          aria-label={`${T.BD.correct} ${paciente_id}`}
          aria-disabled={stale || undefined}
          onClick={() => !stale && open({ tipo: 'corregir', paciente: paciente_id })}
        >
          <Icon name="edit" />
          <span>{T.BD.correct}</span>
        </button>
      ) : (
        <span />
      )}
      <Button
        off={stale}
        aria-label={`${exit}, ${paciente_id}`}
        onClick={() =>
          ended
            ? open({ tipo: 'hecho', draft: { paciente_id, hecho: 'alta' } })
            : open({ tipo: 'salida', paciente: paciente_id })
        }
      >
        {exit}
      </Button>
    </li>
  );
}

/** The bed system keeps a box for somebody who went to another one. */
function Unused({ view, entry }: { view: BoxView; entry: BoxView['sin_uso'][number] }) {
  const { api, board, list, tell, refuse, stale, health } = useTurn();
  const { busy, send } = useOrder();
  const { paciente_id, clave } = entry;
  const notice = list.alertas.find(
    (alert) => alert.vigente && alert.tipo === 'box_sin_uso' && alert.paciente_id === paciente_id,
  );
  const went = list.en_atencion.find((care) => care.paciente_id === paciente_id)?.box;
  const basic = went
    ? T.SB.unused(paciente_id, view.box, went)
    : T.SB.unusedNobody(paciente_id, view.box);

  async function review() {
    const result = await send(
      () => api.confirmRelease(board.turno.turno_id, clave),
      null,
      paciente_id,
    );
    if (!result) return;
    if (result.ok) tell({ text: T.RC16(view.box, paciente_id) });
    else refuse(result.message);
  }

  return (
    <li className="unclear unused">
      <p>
        <Sentence>{health === 'al_dia' ? (notice?.mensaje ?? basic) : basic}</Sentence>
      </p>
      <div className="actions">
        <Button off={busy || stale} onClick={review}>
          {T.BD.reviewed(view.box)}
        </Button>
      </div>
    </li>
  );
}

interface BoxCardProps {
  view: BoxView;
  board: Board;
  context: RowContext;
}

function BoxCard({ view, board, context }: BoxCardProps) {
  const { isNewBox, open } = useTurn();
  const { box, asignado_a, sin_uso, paso_por_registrar } = view;
  const inside = board.en_atencion
    .filter((care) => same(care.box, box))
    .toSorted((a, b) => b.minutos - a.minutos);
  const toMove = asignado_a.flatMap((code): QueueRow[] =>
    board.cola.filter(({ paciente_id }) => paciente_id === code),
  );
  const [first, ...others] = toMove;
  const empty = useUpToDate(T.VA7_BOX);
  const busy = inside.length > 0 || paso_por_registrar || sin_uso.length > 0;
  const count = { 0: T.CF3.nobody, 1: 'figura 1' }[inside.length] ?? T.CF3.some(inside.length);
  const id = `ficha-${box}`;
  return (
    <section className="panel box" data-order={orderOf(view)} data-card={box} aria-labelledby={id}>
      <header>
        <h3 id={id}>{box}</h3>
        <span className="muted">{count}</span>
      </header>
      <div className={first ? 'receive' : 'receive none'}>
        {first ? (
          <>
            <span>
              <PatientCode id={first.paciente_id} />{' '}
              <CategoryBadge category={first.categoria_triage} small />
              <br />
              <span className="state">
                {isNewBox(`${first.paciente_id}:${box}`) && <b className="new">{T.NEW} </b>}
                {others.length > 0 ? (
                  <Button
                    kind="link"
                    onClick={() =>
                      open({ tipo: 'persona', paciente: others[0]?.paciente_id ?? '' })
                    }
                  >
                    {T.ET11_MORE(others.length)}
                  </Button>
                ) : (
                  <SecondAction row={first} context={context} fallback={T.TO_MOVE} />
                )}
              </span>
            </span>
            <MainAction row={first} context={context} />
          </>
        ) : (
          <span className="muted">{T.NOBODY_TO_RECEIVE}</span>
        )}
      </div>
      {busy ? (
        <ul className="scroll" data-rows>
          {paso_por_registrar && (
            <li className="unclear owed">
              <MissingStepContent view={view} />
            </li>
          )}
          {sin_uso.map((entry) => (
            <Unused key={entry.clave} view={view} entry={entry} />
          ))}
          {inside.map((care) => (
            <Inside key={care.paciente_id} care={care} />
          ))}
        </ul>
      ) : (
        <EmptyState>{empty}</EmptyState>
      )}
    </section>
  );
}

/** On a phone, first what has to be done. */
function orderOf(view: BoxView): number {
  if (view.paso_por_registrar) return -1;
  if (view.asignado_a.length > 0 || view.sin_uso.length > 0) return 0;
  return view.en_atencion.length > 0 ? 1 : 2;
}

const isQuiet = (view: BoxView) => orderOf(view) === 2;

export function BoxesView() {
  const { list, listPending, listProps, ended, refused, refusal, refuse, go } = useTurn();
  const narrow = useNarrow();
  const main = useRef<HTMLElement>(null);
  const { first, second, missing } = nowModel(list, listPending);
  const context = { board: list, ended, refused };
  const boxes = narrow ? list.boxes.toSorted((a, b) => orderOf(a) - orderOf(b)) : list.boxes;
  const shown = narrow ? boxes.filter((view) => !isQuiet(view)) : boxes;
  const quiet = list.boxes.filter(isQuiet).map(({ box }) => box);

  useEffect(() => refuse(null), [refuse]);

  function showBoxed() {
    openQueueWith('con_box');
    go('cola');
  }

  const isBoxHalf = (half: typeof first) => half.title === T.ET11 || half.title === T.ET12.c1;
  const lead = isBoxHalf(first) ? first : isBoxHalf(second) ? second : first;
  return (
    <main className="body v-boxes" ref={main} {...listProps}>
      <h2 id={TITLE_ID} tabIndex={-1} className="view-title">
        Boxes
      </h2>
      <div className="top">
        {ended ? (
          <EndedCard pastFact={false} />
        ) : (
          <section className="now" aria-label="Qué hago ahora">
            {refusal ? (
              <div className="half refusal" role="alert">
                <p>
                  <Sentence>{refusal}</Sentence>
                </p>
                <Button kind="link" onClick={() => refuse(null)}>
                  {T.BD.close}
                </Button>
              </div>
            ) : missing && !('row' in lead && lead.primary) ? (
              <MissingStep box={missing.box} />
            ) : (
              <HalfView half={lead} onMore={showBoxed} />
            )}
          </section>
        )}
        <div className="note">
          <p>{T.CF4}</p>
          <p>
            {T.CA5}. {!narrow && <HeldNotice />}
          </p>
          <p className="done-slot" role="status">
            <ReceiptLine />
          </p>
        </div>
      </div>
      <p className="note phone-note">
        <span>{T.CF4}</span>
        {narrow && <HeldNotice />}
      </p>
      {shown.map((view) => (
        <BoxCard key={view.box} view={view} board={list} context={context} />
      ))}
      {narrow && quiet.length > 0 && <p className="nobody">{T.NOBODY_IN(quiet)}</p>}
    </main>
  );
}
