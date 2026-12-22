import { type SubmitEvent, useState } from 'react';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { PatientField } from '../components/fields.tsx';
import { Sentence } from '../components/pieces.tsx';
import { clockTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Cancel, Close, Failure, placeIn, usePerson } from './shared.tsx';

/** Two people with one code: the second one gets hers, with the hours it already had. */
export function AnotherPersonDialog({ patient }: { patient: string }) {
  const { api, board, close, tell, stale } = useTurn();
  const { unclear: current } = usePerson(patient);
  const [row] = useState(current);
  const [code, setCode] = useState('');
  const [free, setFree] = useState(false);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const id = board.turno.turno_id;

  if (!row?.categoria) {
    return (
      <Dialog title={T.BD.another} onClose={close}>
        <p role="alert">{T.CF8_GONE(patient)}</p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }
  const { categoria, desde, eventos } = row;
  const triaged = row.hora_categoria ?? desde;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || stale || code === '') return;
    setFailure(null);
    const result = await send(
      async () => {
        const arrival = await api.arrival(id, code, { hora: desde });
        // Already known: hers would be mixed with those of a third person.
        if (!arrival.cambio || !arrival.episodio) return false;
        const { visita } = arrival.episodio;
        await api.triage(id, code, { visita, categoria, hora: triaged });
        await api.clarify(id, patient, { eventos });
        return true;
      },
      T.FACT.llegada,
      code,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    if (!result.value) return setFailure(T.ANOTHER.used(code));
    tell({ text: T.RC2(code, categoria, placeIn(result.board, code)) });
    close(true);
  }

  return (
    <Dialog title={<Sentence>{T.ANOTHER.title(patient)}</Sentence>} onClose={close}>
      <form className="dialog-form" onSubmit={submit}>
        <p>{T.ANOTHER.text(clockTime(desde), categoria, clockTime(triaged))}</p>
        <PatientField label={T.ANOTHER.code} value={code} onChange={setCode} free={free} first />
        {!free && (
          <Button kind="link" onClick={() => setFree(true)}>
            {T.BD.otherCode}
          </Button>
        )}
        <Failure message={failure} />
        <div className="actions">
          <Cancel />
          <Button submit kind={code ? 'primary' : undefined} off={code === '' || busy || stale}>
            {T.ANOTHER.go}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
