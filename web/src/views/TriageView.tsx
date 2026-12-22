import { type SubmitEvent, useRef, useState } from 'react';
import { Button } from '../components/Button.tsx';
import { EndedCard } from '../components/EndedCard.tsx';
import { PatientField } from '../components/fields.tsx';
import { HeldNotice } from '../components/HeldNotice.tsx';
import { useUpToDate } from '../components/NowCard.tsx';
import { EmptyState, PatientCode, Sentence } from '../components/pieces.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { MissingStepContent, UnclearContent } from '../components/Unclear.tsx';
import { TITLE_ID, useKeptScroll, useNarrow, useRovingRows } from '../hooks.ts';
import { clockTime, durationLabel } from '../lib/format.ts';
import { isUrgent } from '../lib/pending.ts';
import { hasCalls } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';

/** Where somebody with that code already is, and since when. */
function useKnown() {
  const { board } = useTurn();
  return (code: string): { hour: string } | null => {
    const same = ({ paciente_id }: { paciente_id: string }) =>
      paciente_id.toLowerCase() === code.toLowerCase();
    const waiting = board.cola.find(same);
    if (waiting) return { hour: clockTime(waiting.hora_triage) };
    const arrived = board.esperando_triage.find(same);
    if (arrived) return { hour: clockTime(arrived.hora_llegada) };
    const care = board.en_atencion.find(same);
    if (care) return { hour: clockTime(care.desde) };
    const unclear = board.por_aclarar.find(same);
    return unclear ? { hour: clockTime(unclear.desde) } : null;
  };
}

function ArrivalForm({ primary }: { primary: boolean }) {
  const { api, board, open, tell, stale, newTurn } = useTurn();
  const { busy, send } = useOrder();
  const known = useKnown();
  const [code, setCode] = useState('');
  const [free, setFree] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** Somebody with that code is already here: nothing is sent without asking. */
  const [asked, setAsked] = useState<{ code: string; hour: string } | null>(null);
  const field = useRef<HTMLFormElement>(null);
  const { estado } = board.turno.registros;

  if (estado === 'sin_llegadas' || estado === 'lleno') {
    const full = estado === 'lleno';
    return (
      <section className="arrive closed" aria-label={T.BD.arrival}>
        <p>
          <span className="long">{full ? T.RZ15 : T.TE26}</span>
          <span className="short">{full ? T.TE28 : T.TE27}</span>
        </p>
        <Button onClick={newTurn}>{T.BD.newTurn}</Button>
      </section>
    );
  }

  const focusField = () => field.current?.querySelector('input')?.focus();

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || stale || code === '') return;
    setFailure(null);
    const here = known(code);
    if (here) return setAsked({ code, hour: here.hour });
    const result = await send(
      () => api.arrival(board.turno.turno_id, code, {}),
      T.FACT.llegada,
      code,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    const hour = result.value.episodio?.hora_llegada.slice(11, 16) ?? '';
    // Another screen registered that code a moment before: it is not known to be the same person.
    if (!result.value.cambio) return setAsked({ code, hour });
    tell({
      text: T.RC1(code, hour),
      ...(hasCalls(board) && {
        action: { text: T.BD.giveCode, dialog: { tipo: 'codigo', paciente: code } },
      }),
    });
    setCode('');
    focusField();
  }

  if (asked) {
    return (
      <section className="arrive ask" aria-label={T.BD.arrival}>
        <p role="alert">
          <Sentence>{T.CF13.ask(asked.code, asked.hour)}</Sentence>
        </p>
        <Button
          autoFocus
          onClick={() => {
            tell({ text: T.CF14(asked.code) });
            open({ tipo: 'persona', paciente: asked.code });
            setAsked(null);
            setCode('');
          }}
        >
          {T.CF13.same}
        </Button>
        <Button
          onClick={() => {
            setAsked(null);
            setCode('');
            requestAnimationFrame(focusField);
          }}
        >
          {T.BD.another}
        </Button>
      </section>
    );
  }
  return (
    <form className="arrive" ref={field} onSubmit={submit} aria-label={T.BD.arrival}>
      <h3>{T.BD.arrival}</h3>
      <PatientField
        label="Paciente"
        hideLabel
        value={code}
        onChange={(value) => {
          setCode(value);
          setFailure(null);
        }}
        free={free}
        off={stale}
      />
      <Button submit kind={primary ? 'primary' : undefined} off={busy || stale}>
        {T.BD.arrival}
      </Button>
      <Button kind="link" onClick={() => setFree(!free)}>
        {free ? 'Código PAC-' : T.BD.otherCode}
      </Button>
      {failure && (
        <p className="err" role="alert">
          <Sentence>{failure}</Sentence>
        </p>
      )}
    </form>
  );
}

function WaitingPanel() {
  const { list, listPending, listProps, open, stale, ended } = useTurn();
  const scroller = useRef<HTMLUListElement>(null);
  const { onKeyDown, onFocusRow } = useRovingRows(scroller);
  const listed = new Set(listPending.sin_triage.personas);
  const rows = list.esperando_triage
    .filter(({ paciente_id }) => listed.has(paciente_id))
    .toSorted((a, b) => b.espera_min - a.espera_min);
  const empty = useUpToDate(T.VA5);
  return (
    <section className="panel" aria-labelledby="esperando-triage" {...listProps}>
      <header>
        <h3 id="esperando-triage">{T.WAITING_TRIAGE.title}</h3>
        <span className="muted">{rows.length}</span>
        <span className="done-slot only-phone" role="status">
          <ReceiptLine />
        </span>
      </header>
      {rows.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <ul className="scroll" ref={scroller} data-rows onKeyDown={onKeyDown} onFocus={onFocusRow}>
          {rows.map((row, index) => (
            <li key={row.paciente_id} className="waiting" data-row={row.paciente_id}>
              <PatientCode id={row.paciente_id} stop />
              <p>
                <b>{durationLabel(row.espera_min)}</b>
                <br />
                <span>
                  llegó <span className="long">a las </span>
                  {clockTime(row.hora_llegada)}
                </span>
              </p>
              <Button
                kind={index === 0 && !ended ? 'primary' : undefined}
                data-main={index === 0 ? '' : undefined}
                off={stale}
                data-stop=""
                aria-label={`${ended ? T.BD.pastFact : T.BD.triage}, ${row.paciente_id}`}
                onClick={() =>
                  ended
                    ? open({
                        tipo: 'hecho',
                        draft: { paciente_id: row.paciente_id, hecho: 'triage' },
                      })
                    : open({ tipo: 'triage', paciente: row.paciente_id })
                }
              >
                {ended ? T.BD.pastFact : T.BD.triage}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <footer>
        <span className="done-slot" role="status">
          <ReceiptLine />
        </span>
        <span className="muted when-idle">{T.WAITING_TRIAGE.order}</span>
      </footer>
    </section>
  );
}

function UnclearPanel() {
  const { list, listProps } = useTurn();
  const scroller = useRef<HTMLUListElement>(null);
  useKeptScroll(scroller, 'por-aclarar');
  const { por_aclarar, boxes } = list;
  const missing = boxes.filter(({ paso_por_registrar }) => paso_por_registrar);
  const urgent = por_aclarar.filter(isUrgent);
  const rest = por_aclarar.filter((row) => !isUrgent(row));
  const total = por_aclarar.length + missing.length;
  const empty = useUpToDate(T.VA6);
  const row = (item: (typeof por_aclarar)[number]) => (
    <li key={item.paciente_id} className="unclear" data-card={item.paciente_id}>
      <UnclearContent row={item} code />
    </li>
  );
  return (
    <section
      className="panel"
      aria-labelledby="por-aclarar"
      data-urgent={urgent.length > 0 || undefined}
      {...listProps}
    >
      <header>
        <h3 id="por-aclarar">{T.PANEL.unclear}</h3>
        <span className="muted">{total}</span>
        <span className="held">
          <HeldNotice />
        </span>
      </header>
      {total === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <ul className="scroll" ref={scroller}>
          {urgent.map(row)}
          {missing.map((view) => (
            <li key={view.box} className="unclear owed" data-card={view.box}>
              <MissingStepContent view={view} />
            </li>
          ))}
          {rest.map(row)}
        </ul>
      )}
      <footer>{T.UNCLEAR_FOOT}</footer>
    </section>
  );
}

export function TriageView() {
  const { ended, listPending, stale } = useTurn();
  const narrow = useNarrow();
  const nobody = listPending.sin_triage.personas.length === 0;
  const urgent = listPending.por_aclarar_urgente.personas.length > 0;
  return (
    <main className="body v-triage">
      <h2 id={TITLE_ID} tabIndex={-1} className="view-title">
        Triage
      </h2>
      {ended ? <EndedCard className="wide" /> : <ArrivalForm primary={nobody && !stale} />}
      {narrow && urgent ? (
        <>
          <UnclearPanel />
          <WaitingPanel />
        </>
      ) : (
        <>
          <WaitingPanel />
          <UnclearPanel />
        </>
      )}
    </main>
  );
}
