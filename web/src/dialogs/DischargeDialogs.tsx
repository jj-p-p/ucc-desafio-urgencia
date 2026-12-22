import { useState } from 'react';
import type { DischargeType, LocalDateTime } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Sentence } from '../components/pieces.tsx';
import { clockTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Cancel, Close, Failure, hourOf, usePerson } from './shared.tsx';

/** With `at`, the exit is the one before a visit that is already known. */
export function DischargeDialog({ patient, at }: { patient: string; at?: LocalDateTime }) {
  const { api, board, close, open, tell, stale } = useTurn();
  const { care: current } = usePerson(patient);
  const [care] = useState(current);
  const [stays, setStays] = useState(false);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const off = busy || stale;

  if (!care || !current) {
    return (
      <Dialog title={T.BD.discharge} onClose={close}>
        <p role="alert">{T.CF8_GONE(patient)}</p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }

  async function leave(tipo: DischargeType) {
    if (!care) return;
    setFailure(null);
    const order = { visita: care.visita, tipo, ...(at && { hora: at }) };
    const result = await send(
      () => api.discharge(board.turno.turno_id, patient, order),
      T.FACT[tipo],
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    const { episodio, evento_anulable, cambio } = result.value;
    // Closing the first visit lets the next one in: the answer is about the last one.
    const hour = at ? clockTime(at) : hourOf(episodio?.hora_cierre) || clockTime(board.reloj.hora);
    if (!cambio) tell({ text: T.RC6(patient, hour) });
    else {
      tell({
        text: T.RC4(patient, tipo, hour),
        ...(evento_anulable &&
          !at && {
            action: {
              text: T.BD.annulDischarge,
              dialog: {
                tipo: 'anular_salida',
                paciente: patient,
                box: care.box,
                evento: evento_anulable,
              },
            },
          }),
      });
    }
    close(true);
  }

  if (at && stays) {
    return (
      <Dialog
        key="sigue"
        title={<Sentence>{T.CF9.title(patient, care.box)}</Sentence>}
        onClose={close}
      >
        <p role="status">
          <Sentence>{T.CF10(patient, care.box)}</Sentence>
        </p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={
        <Sentence>{at ? T.CF9.title(patient, care.box) : T.CF11.title(patient, care.box)}</Sentence>
      }
      onClose={close}
    >
      <p>{T.CF11.hour(clockTime(at ?? board.reloj.hora))}</p>
      <Failure message={failure} />
      <div className="choices two">
        <Button off={off} onClick={() => leave('alta')}>
          {at ? T.CF9.discharged : T.BD.discharged}
        </Button>
        <Button off={off} onClick={() => leave('hospitalizacion')}>
          {at ? T.CF9.admitted : T.BD.admitted}
        </Button>
      </div>
      <div className="actions">
        {at ? (
          <Button onClick={() => setStays(true)}>{T.CF9.still}</Button>
        ) : (
          <Button
            kind="link"
            onClick={() => {
              close();
              open({ tipo: 'hecho', draft: { paciente_id: patient, hecho: 'alta' } });
            }}
          >
            {T.BD.pastFact}
          </Button>
        )}
        <Cancel first />
      </div>
    </Dialog>
  );
}

interface AnnulProps {
  patient: string;
  event: string;
  /** An exit, or if missing an arrival. */
  box?: string;
}

/** Undoes an exit or an arrival registered on the board. */
export function AnnulDialog({ patient, event, box }: AnnulProps) {
  const { api, board, close, tell, stale } = useTurn();
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const button = box ? T.BD.annulDischarge : T.BD.annulArrival;

  async function annul() {
    setFailure(null);
    const result = await send(
      () => api.annul(board.turno.turno_id, event, { motivo: 'error_de_registro' }),
      null,
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: box ? T.RC25(patient, box) : T.RC23(patient) });
    close(true);
  }

  return (
    <Dialog title={button} onClose={close}>
      <p>
        <Sentence>{box ? T.CO11(patient, box) : T.CO9(patient)}</Sentence>
      </p>
      <Failure message={failure} />
      <div className="actions">
        <Cancel first />
        <Button kind="primary" off={busy || stale} onClick={annul}>
          {button}
        </Button>
      </div>
    </Dialog>
  );
}
