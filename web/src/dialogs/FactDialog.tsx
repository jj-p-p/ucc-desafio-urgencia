import { type SubmitEvent, useState } from 'react';
import type { CategoryNumber, LocalDateTime } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Field, ID_PATTERN, Levels, PatientField, TextField } from '../components/fields.tsx';
import { Notice, Sentence } from '../components/pieces.tsx';
import { addMinutes, clockTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { type FactDraft, useOrder, useTurn } from '../turn.ts';
import { Cancel, Failure } from './shared.tsx';

type Fact = NonNullable<FactDraft['hecho']>;
const FACTS = Object.keys(T.UI46) as Fact[];

/** The days a fact may be from: up to 24 hours before the turn started, until now. */
function daysOf(start: LocalDateTime, now: LocalDateTime): string[] {
  const days: string[] = [];
  let day = addMinutes(start, -24 * 60).slice(0, 10);
  while (day <= now.slice(0, 10)) {
    days.push(day);
    day = addMinutes(`${day}T00:00`, 24 * 60).slice(0, 10);
  }
  return days.toReversed();
}

const dayText = (day: string) => `${day.slice(8, 10)}-${day.slice(5, 7)}`;

/**
 * The only form with an hour. It sends the same orders as the buttons, so what is registered here
 * can also be corrected.
 */
export function FactDialog({ draft }: { draft: FactDraft }) {
  const { api, board, close, tell, stale, ended } = useTurn();
  const { reloj, turno } = board;
  const { registros } = turno;
  const [patient, setPatient] = useState(draft.paciente_id ?? '');
  const [free, setFree] = useState(
    draft.paciente_id !== undefined && !/^PAC-\d+$/.test(draft.paciente_id),
  );
  const [fact, setFact] = useState<Fact | ''>(draft.hecho ?? '');
  const [day, setDay] = useState((draft.hora ?? reloj.hora).slice(0, 10));
  const [time, setTime] = useState(draft.hora ? clockTime(draft.hora) : '');
  const [category, setCategory] = useState<CategoryNumber | null>(draft.categoria ?? null);
  const [box, setBox] = useState(draft.box ?? '');
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);

  const at = time === '' ? null : `${day}T${time}`;
  const noArrivals = registros.estado === 'sin_llegadas' || registros.estado === 'lleno';
  let problem: string | null = null;
  if (at && ended && at >= reloj.fin) problem = T.TE8(clockTime(reloj.fin));
  else if (at && at > reloj.hora) problem = T.YO3(clockTime(reloj.hora));
  else if (fact === 'llegada' && noArrivals) {
    problem = registros.estado === 'lleno' ? T.RZ15 : T.TE26;
  }
  const ready =
    at !== null &&
    patient !== '' &&
    fact !== '' &&
    problem === null &&
    (fact !== 'triage' || category !== null) &&
    (fact !== 'atencion' || box !== '');
  const days = daysOf(reloj.inicio, reloj.hora);
  const known = (code: string) => {
    const same = ({ paciente_id }: { paciente_id: string }) =>
      paciente_id.toLowerCase() === code.toLowerCase();
    return (
      board.en_atencion.find(same) ?? board.cola.find(same) ?? board.esperando_triage.find(same)
    );
  };

  /** The mark of the visit the fact belongs to; whoever already left is only in the panel. */
  async function visitOf(code: string): Promise<string> {
    const row = known(code);
    if (row) return row.visita;
    const { episodios } = await api.patient(turno.turno_id, code);
    return episodios.at(-1)?.visita ?? '';
  }

  async function register() {
    if (!at || !fact) return null;
    const id = turno.turno_id;
    const hora = at;
    if (fact === 'llegada') return api.arrival(id, patient, { hora });
    const visita = await visitOf(patient);
    if (fact === 'triage' && category) {
      return api.triage(id, patient, { visita, categoria: category, hora });
    }
    if (fact === 'atencion') return api.care(id, patient, { visita, box, hora });
    if (fact === 'triage') return null;
    return api.discharge(id, patient, { visita, tipo: fact, hora });
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!ready || busy || stale || !at || !fact) return;
    setFailure(null);
    let name: string;
    if (fact === 'triage') name = T.FACT.triage(category ?? 0);
    else name = fact === 'atencion' ? T.FACT.atencion(box) : T.FACT[fact];
    const unclear = board.por_aclarar.find(({ paciente_id }) => paciente_id === patient);
    const result = await send(register, name, patient);
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    if (!result.value?.cambio) return setFailure(T.RC10(name, patient));
    const isExit = fact === 'alta' || fact === 'hospitalizacion';
    const moved = isExit && unclear?.causa === 'falta_llegada' && unclear.visita !== null;
    tell({
      text: moved ? T.RC27(patient, clockTime(at)) : T.RC9(name, patient, clockTime(at)),
    });
    close(true);
  }

  return (
    <Dialog title={T.YO1} onClose={close}>
      <form className="dialog-form" onSubmit={submit}>
        <p className="muted">{T.YO2}</p>
        <PatientField
          label={T.FIELD.patient}
          value={patient}
          onChange={setPatient}
          free={free}
          first={!draft.paciente_id}
        />
        {!draft.paciente_id && !free && (
          <Button kind="link" className="small" onClick={() => setFree(true)}>
            {T.BD.otherCode}
          </Button>
        )}
        <Field label={T.FIELD.what}>
          {(id) => (
            <select
              id={id}
              className="field"
              required
              value={fact}
              onChange={(event) => setFact(event.target.value as Fact)}
            >
              <option value="" disabled>
                {T.CHOOSE_FACT}
              </option>
              {FACTS.map((value) => (
                <option key={value} value={value}>
                  {T.UI46[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {fact === 'triage' && (
          <Levels legend={T.FIELD.category} value={category} onChange={setCategory} />
        )}
        {fact === 'atencion' && (
          <>
            <TextField
              label={T.FIELD.box}
              required
              autoComplete="off"
              pattern={ID_PATTERN}
              list="boxes-del-turno"
              value={box}
              onChange={(event) => setBox(event.target.value.trim())}
            />
            <datalist id="boxes-del-turno">
              {board.boxes.map((view) => (
                <option key={view.box} value={view.box} />
              ))}
            </datalist>
          </>
        )}
        <div className="grid2">
          <Field label={T.FIELD.day}>
            {(id) => (
              <select
                id={id}
                className="field"
                value={day}
                onChange={(event) => setDay(event.target.value)}
              >
                {[...new Set([...days, day])].map((value) => (
                  <option key={value} value={value}>
                    {dayText(value)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <TextField
            label={T.FIELD.hour}
            type="time"
            required
            value={time}
            {...(draft.paciente_id && draft.hecho && !draft.hora && { 'data-first': '' })}
            onChange={(event) => setTime(event.target.value)}
          />
        </div>
        <div className="reserved" role="status">
          {problem && !failure && (
            <Notice>
              <Sentence>{problem}</Sentence>
            </Notice>
          )}
        </div>
        <Failure message={failure} />
        <div className="actions">
          <Cancel />
          <Button submit kind={ready ? 'primary' : undefined} off={!ready || busy || stale}>
            {T.BD.atThatTime}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
