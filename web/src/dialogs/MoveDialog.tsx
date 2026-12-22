import { useState } from 'react';
import type { Board, CareRow, QueueRow } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { CategoryBadge, Sentence } from '../components/pieces.tsx';
import { clockTime } from '../lib/format.ts';
import { boxOf } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { type Receipt, useOrder, useTurn } from '../turn.ts';
import { BoxPicker, isBoxName, peopleIn } from './BoxPicker.tsx';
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

/** Their own box if nobody is there, or the first empty one that waits for nobody. */
function firstChoice(board: Board, row: QueueRow): string {
  const own = boxOf(row);
  const empty = board.boxes.filter(({ box }) => peopleIn(board, box).length === 0);
  const mine = empty.find(({ box }) => box === own);
  return (mine ?? empty.find(({ asignado_a }) => asignado_a.length === 0))?.box ?? own ?? '';
}

/**
 * Only when there is something to decide. A box in use is never chosen as if it were empty: whoever
 * is there leaves first, in the same click.
 */
export function MoveDialog({ patient }: { patient: string }) {
  const { api, board, close, go, tell, stale, ended } = useTurn();
  const { row: current, care } = usePerson(patient);
  const [row] = useState(current);
  const [box, setBox] = useState(() => (row ? firstChoice(board, row) : ''));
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

  const turnId = board.turno.turno_id;
  const known = board.boxes.find((view) => view.box.toLowerCase() === box.toLowerCase());
  const name = known?.box ?? box;
  const inside = box === '' ? [] : peopleIn(board, name);
  const [one] = inside;
  const ready = isBoxName(name) && inside.length === 0;
  const off = busy || stale || ended;
  const noneEmpty = board.boxes.every((view) => peopleIn(board, view.box).length > 0);
  const mayShare = row.categoria_triage === 1 && noneEmpty && inside.length > 0;

  async function move(left: string | null, share = false) {
    if (!row) return;
    const order = { visita: row.visita, box: name, ...(share && { compartir: true as const }) };
    const result = await send(
      () => api.care(turnId, patient, order),
      T.FACT.atencion(name),
      patient,
    );
    if (!result) return;
    if (!result.ok) {
      setFailure(left ? T.LEFT_NOT_MOVED(left, patient, result.message) : result.message);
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

  async function leaveAndMove(first: CareRow) {
    setFailure(null);
    const order = { visita: first.visita, tipo: 'alta' as const };
    const result = await send(
      () => api.discharge(turnId, first.paciente_id, order),
      T.EXIT,
      first.paciente_id,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    await move(first.paciente_id);
  }

  const reserved = known?.asignado_a.some((code) => code !== patient);
  let confirmText = ready ? T.BD.moveTo(name) : T.BD.chooseBox;
  if (ready && reserved) confirmText = T.MOVE_ANYWAY;
  let confirm = (
    <Button
      kind={ready ? 'admit' : undefined}
      off={!ready || off}
      onClick={() => {
        setFailure(null);
        void move(null);
      }}
    >
      {confirmText}
    </Button>
  );
  if (one && inside.length === 1) {
    confirm = (
      <Button kind="admit" off={off} onClick={() => leaveAndMove(one)}>
        {T.LEFT_AND_MOVE(one.paciente_id, patient)}
      </Button>
    );
  } else if (one) {
    confirm = (
      <Button
        onClick={() => {
          close();
          go('boxes');
        }}
      >
        {T.SEE_BOX(name)}
      </Button>
    );
  }

  return (
    <Dialog title={<Sentence>{T.CF1(patient, null)}</Sentence>} size="wide" onClose={close}>
      <p className="meta">
        <CategoryBadge category={row.categoria_triage} />
        {T.CF2(current.espera_min)}
      </p>
      <BoxPicker patient={patient} value={box} onChange={setBox} />
      <Failure message={failure} />
      <div className="actions">
        <Cancel first />
        {mayShare && (
          <Button off={off} onClick={() => move(null, true)}>
            {T.SHARE(name, inside.length === 1 ? (one?.paciente_id ?? null) : null)}
          </Button>
        )}
        {confirm}
      </div>
    </Dialog>
  );
}
