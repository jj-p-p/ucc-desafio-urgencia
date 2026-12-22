import { useState } from 'react';
import type { CategoryNumber } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Levels, Options } from '../components/fields.tsx';
import { Notice, Sentence } from '../components/pieces.tsx';
import { clockTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Cancel, Close, Failure, goalOf, placeIn, usePerson } from './shared.tsx';

export function TriageDialog({ patient }: { patient: string }) {
  const { api, board, close, tell, stale, ended } = useTurn();
  const { untriaged, unclear, row } = usePerson(patient);
  const [visit] = useState(untriaged?.visita ?? unclear?.visita ?? null);
  const [category, setCategory] = useState<CategoryNumber | null>(null);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);

  if (visit === null || row) {
    return (
      <Dialog title={T.CF12.title(patient)} onClose={close}>
        <p role="alert">
          <Sentence>
            {row ? `${T.RC2(patient, row.categoria_triage, row.posicion)}` : T.CF8_GONE(patient)}
          </Sentence>
        </p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }

  async function confirm() {
    if (category === null || visit === null) return;
    setFailure(null);
    const result = await send(
      () => api.triage(board.turno.turno_id, patient, { visita: visit, categoria: category }),
      T.FACT.triage(category),
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    const kept = result.value.episodio?.categoria_triage ?? category;
    tell({ text: T.RC2(patient, kept, placeIn(result.board, patient)) });
    close(true);
  }

  return (
    <Dialog title={<Sentence>{T.CF12.title(patient)}</Sentence>} onClose={close}>
      <Levels legend="Categoría" value={category} onChange={setCategory} />
      <p className="reserved-line" role="status">
        {category && T.CF12.goal(patient, category, goalOf(board.resumen.por_triage, category))}
      </p>
      <Failure message={failure} />
      <div className="actions">
        <Cancel />
        <Button
          kind={category ? 'primary' : undefined}
          off={category === null || busy || stale || ended}
          onClick={confirm}
        >
          {category ? T.BD.confirm(category) : T.BD.chooseCategory}
        </Button>
      </div>
    </Dialog>
  );
}

type Why = 'empeoro' | 'mal';

/** Asks first what happened: getting worse and writing it wrong are not the same fact. */
export function CategoryDialog({ patient }: { patient: string }) {
  const { api, board, close, open, tell, stale, ended } = useTurn();
  const { row: current } = usePerson(patient);
  const [row] = useState(current);
  const [why, setWhy] = useState<Why | null>(null);
  const [category, setCategory] = useState<CategoryNumber | null>(null);
  const [annulling, setAnnulling] = useState(false);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const turnId = board.turno.turno_id;

  if (!row || !current) {
    return (
      <Dialog title={T.BD.changeCategory} onClose={close}>
        <p role="alert">{T.CF8_GONE(patient)}</p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }
  const from = row.categoria_triage;
  const own = row.evento_anulable;
  const hour = clockTime(row.hora_triage);
  const off = busy || stale;

  async function worse(thenBox: boolean) {
    if (category === null || !row) return;
    setFailure(null);
    const order = { visita: row.visita, categoria: category, empeoro: true };
    const result = await send(
      () => api.triage(turnId, patient, order),
      T.FACT.triage(category),
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: T.RC22(patient, clockTime(board.reloj.hora), from) });
    close(true);
    if (thenBox) open({ tipo: 'pasar', paciente: patient });
  }

  async function correct() {
    if (category === null || !row || !own) return;
    setFailure(null);
    const order = { visita: row.visita, categoria: category, corrige: own };
    const result = await send(
      () => api.triage(turnId, patient, order),
      T.FACT.triage(category),
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: T.RC18(patient, from, category, placeIn(result.board, patient)) });
    close(true);
  }

  async function annul() {
    if (!own) return;
    setFailure(null);
    const result = await send(
      () => api.annul(turnId, own, { motivo: 'persona_equivocada' }),
      null,
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: T.RC24(patient) });
    close(true);
  }

  if (annulling) {
    return (
      <Dialog title={T.BD.annulTriage} onClose={close} key="annul">
        <p>
          <Sentence>{T.CO10(patient)}</Sentence>
        </p>
        <Failure message={failure} />
        <div className="actions">
          <Cancel first />
          <Button kind="primary" off={off} onClick={annul}>
            {T.BD.annulTriage}
          </Button>
        </div>
      </Dialog>
    );
  }

  const text = () => {
    if (category === null) return null;
    if (why === 'empeoro') return T.CO6(patient, category, from);
    const over = current.espera_min - goalOf(board.resumen.por_triage, category);
    return category < from
      ? T.CO7(patient, category, hour, from, over)
      : T.CO8(patient, category, hour, from);
  };
  const choices = [
    {
      value: 'empeoro' as const,
      title: T.CO5.worse,
      text: T.CO5_HELP.worse,
      off: ended || from === 1,
    },
    ...(own
      ? [{ value: 'mal' as const, title: T.CO5.wrong, text: T.CO5_HELP.wrong, off: false }]
      : []),
  ];
  return (
    <Dialog title={<Sentence>{T.CO5.title(patient, from, hour)}</Sentence>} onClose={close}>
      <Options
        legend="Qué pasó"
        className="choices"
        optionClass="choice"
        value={why}
        onChange={(next) => {
          setWhy(next);
          setCategory(null);
        }}
        options={choices.map((choice) => ({
          value: choice.value,
          off: choice.off,
          content: (
            <>
              <b>{choice.title}</b>
              <span>{choice.text}</span>
            </>
          ),
        }))}
      />
      {!own && <p className="muted">{T.CO5.notHere}</p>}
      {why && (
        <>
          <Levels
            legend={why === 'empeoro' ? 'Categoría de ahora' : 'Categoría correcta'}
            value={category}
            onChange={setCategory}
            current={from}
            {...(why === 'empeoro' && { below: from })}
          />
          <div className="reserved" role="status">
            {category && (
              <Notice>
                <Sentence>{text() ?? ''}</Sentence>
              </Notice>
            )}
          </div>
        </>
      )}
      <Failure message={failure} />
      <div className="actions">
        {why === 'mal' && !row.asignacion && (
          <Button kind="link" onClick={() => setAnnulling(true)}>
            {T.CO10_LINK}
          </Button>
        )}
        <Cancel />
        {why === 'empeoro' && (
          <>
            <Button off={off || category === null} onClick={() => worse(false)}>
              {T.BD.worseOnly}
            </Button>
            <Button
              kind={category ? 'primary' : undefined}
              off={off || category === null}
              onClick={() => worse(true)}
            >
              {T.BD.worseAndBox}
            </Button>
          </>
        )}
        {why === 'mal' && (
          <Button
            kind={category ? 'primary' : undefined}
            off={off || category === null}
            onClick={correct}
          >
            {category ? T.BD.correctTo(category) : T.BD.chooseCategory}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
