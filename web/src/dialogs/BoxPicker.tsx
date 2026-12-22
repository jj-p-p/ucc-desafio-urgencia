import { useState } from 'react';
import type { Board, BoxView, CareRow } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { ID_PATTERN, Options, TextField } from '../components/fields.tsx';
import { Notice, Sentence } from '../components/pieces.tsx';
import { clockTime, durationLabel } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const peopleIn = (board: Board, box: string): CareRow[] =>
  board.en_atencion.filter((row) => same(row.box, box)).toSorted((a, b) => a.minutos - b.minutos);

function BoxOption({ board, view, patient }: { board: Board; view: BoxView; patient: string }) {
  const people = peopleIn(board, view.box);
  const [newest] = people;
  const waits = view.asignado_a.find((code) => code !== patient);
  let text = T.CF3.nobody;
  if (newest) text = people.length === 1 ? newest.paciente_id : T.CF3.some(people.length);
  let more = newest ? durationLabel(newest.minutos) : ' ';
  if (waits && !newest) more = T.CF3.waits(waits);
  return (
    <>
      {view.box}
      <small className={newest ? undefined : 'empty-box'}>{text}</small>
      <small>{more}</small>
    </>
  );
}

/** What to look at before sending somebody to that box, or null. */
function boxWarning(board: Board, box: string, patient: string): string | null {
  const others = peopleIn(board, box).filter(({ paciente_id }) => paciente_id !== patient);
  const [one] = others;
  if (one && others.length === 1) return T.CF5.one(box, one.paciente_id, clockTime(one.desde));
  if (one) return T.CF5.some(box, others.length);
  const view = board.boxes.find((candidate) => same(candidate.box, box));
  if (view?.paso_por_registrar) return `${T.FR14(view.box, 0)}.`;
  const shared = view?.asignado_a.find((code) => code !== patient);
  if (shared) return T.CF5.assigned(box, shared);
  return view ? null : T.CF6(box);
}

interface BoxPickerProps {
  patient: string;
  /** The box as the service knows it, or what was typed; empty while there is none. */
  value: string;
  onChange: (box: string) => void;
}

/** The eight boxes in sight, with who is in each one. */
export function BoxPicker({ patient, value, onChange }: BoxPickerProps) {
  const { board, open } = useTurn();
  const [other, setOther] = useState(false);
  const known = board.boxes.find(({ box }) => same(box, value));
  const warning = value ? boxWarning(board, known?.box ?? value, patient) : null;
  const missing = known?.paso_por_registrar;
  return (
    <>
      <Options
        legend="Box"
        className="boxes"
        optionClass="box-option"
        value={other ? null : (known?.box ?? null)}
        onChange={(box) => {
          setOther(false);
          onChange(box);
        }}
        options={board.boxes.map((view) => ({
          value: view.box,
          content: <BoxOption board={board} view={view} patient={patient} />,
        }))}
      />
      <p className="note">
        {!other && (
          <Button
            kind="link"
            onClick={() => {
              setOther(true);
              onChange('');
            }}
          >
            {T.BD.otherBox}
          </Button>
        )}
      </p>
      {other && (
        <TextField
          label={T.BD.otherBox}
          autoFocus
          autoComplete="off"
          required
          pattern={ID_PATTERN}
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
        />
      )}
      {/* Always there: choosing another box does not move the buttons. */}
      <div className="reserved" role="status">
        {warning && (
          <Notice>
            <Sentence>{warning}</Sentence>
            {missing && known && (
              <Button
                kind="link"
                onClick={() =>
                  open({
                    tipo: 'hecho',
                    draft: { hecho: 'atencion', box: known.box, hora: missing.hora },
                  })
                }
              >
                {T.BD.whoEntered}
              </Button>
            )}
          </Notice>
        )}
      </div>
    </>
  );
}

const PATTERN = new RegExp(`^${ID_PATTERN}$`);
export const isBoxName = (box: string) => PATTERN.test(box);
