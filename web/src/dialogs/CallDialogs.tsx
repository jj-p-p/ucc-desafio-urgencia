import { useState } from 'react';
import type { CallView } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Sentence } from '../components/pieces.tsx';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Cancel, Close, Failure } from './shared.tsx';

/** The code in big letters, to hand it over to somebody who just arrived. */
export function CodeDialog({ patient }: { patient: string }) {
  const { close } = useTurn();
  return (
    <Dialog title={T.BD.giveCode} onClose={close}>
      <p className="bigcode">{patient}</p>
      <p>
        {T.PS6} {T.PS3.join(' ')}
      </p>
      <div className="actions">
        <Close />
      </div>
    </Dialog>
  );
}

interface CallDialogProps {
  patient: string;
  visit: string;
  call: CallView;
}

/** What can be done with a call that was already made. */
export function CallDialog({ patient, visit, call }: CallDialogProps) {
  const { api, board, close, tell, stale, ended } = useTurn();
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const { box, vez, minutos } = call;
  const turnId = board.turno.turno_id;

  async function run(work: () => Promise<unknown>, text: string) {
    setFailure(null);
    const result = await send(work, null, patient);
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text });
    close(true);
  }

  return (
    <Dialog title={<Sentence>{T.LL4(patient, box)}</Sentence>} onClose={close}>
      <p>{T.BS.called(vez, minutos)}</p>
      <Failure message={failure} />
      <div className="actions">
        <Cancel first />
        <Button
          off={busy || stale}
          onClick={() =>
            run(() => api.annulCall(turnId, patient, { visita: visit, vez }), T.LL2(patient))
          }
        >
          {T.LL.annul}
        </Button>
        {!ended && (
          <Button
            kind="primary"
            off={busy || stale}
            onClick={() =>
              run(() => api.call(turnId, patient, { visita: visit, box, vez }), T.LL1(patient, box))
            }
          >
            {T.LL.again}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
