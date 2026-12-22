import { useState } from 'react';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { CategoryBadge, Sentence } from '../components/pieces.tsx';
import { clockTime } from '../lib/format.ts';
import { boxOf } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { type Receipt, useOrder, useTurn } from '../turn.ts';
import { BoxPicker, isBoxName } from './BoxPicker.tsx';
import { Cancel, Close, Failure, hourOf, usePerson } from './shared.tsx';

/** What to say once somebody appears in a box, and how to take it back. */
export function careReceipt(patient: string, box: string, hour: string, own: boolean): Receipt {
  return {
    text: T.RC3(patient, box, hour),
    short: T.RC3_SHORT(patient, box),
    ...(own && {
      action: { text: T.BD.correct, dialog: { tipo: 'corregir', paciente: patient } },
    }),
  };
}

/**
 * Always asks, also with a box assigned: one click would let a double click move two people. The
 * person and the box stay as they were chosen; who appears in each box keeps up with the turn.
 */
export function MoveDialog({ patient }: { patient: string }) {
  const { api, board, close, tell, stale, ended, listPending } = useTurn();
  const { row: current, care } = usePerson(patient);
  const [row] = useState(current);
  const assigned = row ? boxOf(row) : null;
  const missing = listPending.paso_por_registrar.boxes;
  const offered = assigned && !missing.includes(assigned) ? assigned : '';
  const [box, setBox] = useState(offered);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);

  // Another screen moved them first: there is nothing to confirm.
  if (!row || !current) {
    return (
      <Dialog title={<Sentence>{T.CF1(patient, null)}</Sentence>} size="wide" onClose={close}>
        <p role="alert">
          <Sentence>
            {care ? T.CF8(patient, care.box, clockTime(care.desde)) : T.CF8_GONE(patient)}
          </Sentence>
        </p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }

  const known = board.boxes.find((view) => view.box.toLowerCase() === box.toLowerCase());
  const name = known?.box ?? box;
  const ready = isBoxName(name);

  async function move() {
    if (!row || !ready) return;
    setFailure(null);
    const order = { visita: row.visita, box: name };
    const result = await send(
      () => api.care(board.turno.turno_id, patient, order),
      T.FACT.atencion(name),
      patient,
    );
    if (!result) return;
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    const { episodio, cambio, evento_anulable } = result.value;
    const hour = hourOf(episodio?.hora_atencion);
    const where = episodio?.box ?? name;
    if (cambio) tell(careReceipt(patient, where, hour, evento_anulable !== null));
    else if (episodio?.hora_cierre) tell({ text: T.RC6(patient, hourOf(episodio.hora_cierre)) });
    else tell({ text: T.RC5(patient, where, hour) });
    close(true);
  }

  return (
    <Dialog
      title={<Sentence>{T.CF1(patient, box === '' ? null : name)}</Sentence>}
      size="wide"
      onClose={close}
    >
      <p className="meta">
        <CategoryBadge category={row.categoria_triage} />
        {T.CF2(current.espera_min)}
      </p>
      <BoxPicker patient={patient} value={box} onChange={setBox} />
      <Failure message={failure} />
      <p>{T.CF7}</p>
      <div className="actions">
        <Cancel first />
        <Button
          kind={ready ? 'primary' : undefined}
          off={!ready || busy || stale || ended}
          onClick={move}
        >
          {ready ? T.BD.moveTo(name) : T.BD.chooseBox}
        </Button>
      </div>
    </Dialog>
  );
}
