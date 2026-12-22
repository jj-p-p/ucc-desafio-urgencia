import { useState } from 'react';
import type { AnnulmentReason } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Options } from '../components/fields.tsx';
import { Sentence } from '../components/pieces.tsx';
import { clockTime, minutesBetween } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { BoxPicker, isBoxName } from './BoxPicker.tsx';
import { careReceipt } from './MoveDialog.tsx';
import { Cancel, Close, Failure, hourOf, placeIn, usePerson } from './shared.tsx';

type Step = 'elegir' | 'box' | 'anular' | 'anulado';

const REASONS = Object.entries(T.CO3) as [AnnulmentReason, string][];

/** Another box, or back to the queue: the step was registered here, so it can be undone here. */
export function CorrectDialog({ patient }: { patient: string }) {
  const { api, board, close, open, tell, stale } = useTurn();
  const { care: current } = usePerson(patient);
  const [care] = useState(current);
  const [step, setStep] = useState<Step>('elegir');
  const [box, setBox] = useState('');
  const [reason, setReason] = useState<AnnulmentReason | null>(null);
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const turnId = board.turno.turno_id;
  const own = care?.evento_anulable;

  if (!care || !own || (!current && step !== 'anulado')) {
    return (
      <Dialog title={T.BD.correct} onClose={close}>
        <p role="alert">{T.CF8_GONE(patient)}</p>
        <div className="actions">
          <Close />
        </div>
      </Dialog>
    );
  }
  const hour = clockTime(care.desde);
  const known = board.boxes.find((view) => view.box.toLowerCase() === box.toLowerCase());
  const name = known?.box ?? box;
  const ready = isBoxName(name) && name.toLowerCase() !== care.box.toLowerCase();

  async function change() {
    if (!care || !own || !ready) return;
    setFailure(null);
    const order = { visita: care.visita, box: name, corrige: own };
    const result = await send(
      () => api.care(turnId, patient, order),
      T.FACT.atencion(name),
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    const { episodio, evento_anulable } = result.value;
    tell({
      ...careReceipt(patient, name, hour, evento_anulable !== null),
      text: T.RC17(patient, name, hourOf(episodio?.hora_atencion) || hour, care.box),
    });
    close(true);
  }

  async function annul() {
    if (!care || !own || !reason) return;
    setFailure(null);
    const result = await send(() => api.annul(turnId, own, { motivo: reason }), null, patient);
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    const { episodio } = result.value;
    if (episodio?.etapa === 'en_atencion') {
      tell({ text: T.RC26(patient, episodio.box ?? care.box) });
      return close(true);
    }
    tell({ text: T.RC21(patient, placeIn(result.board, patient)) });
    if (reason === 'persona_equivocada') setStep('anulado');
    else close(true);
  }

  async function nobodyEntered() {
    if (!own) return;
    setFailure(null);
    const result = await send(
      () => api.clarify(turnId, patient, { eventos: [own] }),
      null,
      patient,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    if (care) tell({ text: T.NOBODY_ENTERED(care.box) });
    close(true);
  }

  const off = busy || stale;
  if (step === 'anulado') {
    return (
      <Dialog key="anulado" title={<Sentence>{T.FR14(care.box, 0)}</Sentence>} onClose={close}>
        <p role="status">
          <Sentence>{T.RC20(patient, care.box, hour)}</Sentence>
        </p>
        <Failure message={failure} />
        <div className="actions">
          <Button kind="link" off={off} onClick={nobodyEntered}>
            {T.BD.nobodyEntered}
          </Button>
          <Close />
          <Button
            kind="primary"
            off={off}
            onClick={() => {
              close(true);
              open({
                tipo: 'hecho',
                draft: { hecho: 'atencion', box: care.box, hora: care.desde },
              });
            }}
          >
            {T.BD.whoEntered}
          </Button>
        </div>
      </Dialog>
    );
  }
  if (step === 'box') {
    return (
      <Dialog
        key="box"
        title={<Sentence>{T.CO4.title(patient)}</Sentence>}
        size="wide"
        onClose={close}
      >
        <p>{T.CO4.text(hour)}</p>
        <BoxPicker patient={patient} value={box} onChange={setBox} />
        <Failure message={failure} />
        <div className="actions">
          <Cancel first />
          <Button kind={ready ? 'primary' : undefined} off={!ready || off} onClick={change}>
            {ready ? `Corregir a ${name}` : T.BD.chooseBox}
          </Button>
        </div>
      </Dialog>
    );
  }
  if (step === 'anular') {
    return (
      <Dialog
        key="anular"
        title={<Sentence>{T.CO2.title(patient, care.box)}</Sentence>}
        onClose={close}
      >
        <p>{T.CO2.text(hour, minutesBetween(care.desde, board.reloj.hora))}</p>
        <Options
          legend="Motivo"
          className="choices"
          optionClass="choice"
          value={reason}
          onChange={setReason}
          options={REASONS.map(([value, text]) => ({ value, content: <b>{text}</b> }))}
        />
        <Failure message={failure} />
        <div className="actions">
          <Cancel first />
          <Button
            onClick={() => {
              close();
              open({ tipo: 'salida', paciente: patient });
            }}
          >
            {T.BD.dischargeInstead}
          </Button>
          <Button kind={reason ? 'primary' : undefined} off={!reason || off} onClick={annul}>
            {T.BD.annulStep}
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog key="elegir" title={<Sentence>{T.CO1.title(patient)}</Sentence>} onClose={close}>
      <p>
        <Sentence>{T.CO1_HELP.text(care.box, hour)}</Sentence>
      </p>
      <div className="choices">
        <button type="button" className="choice" onClick={() => setStep('box')}>
          <b>{T.CO1.box}</b>
          <span>{T.CO1_HELP.box}</span>
        </button>
        <button type="button" className="choice" onClick={() => setStep('anular')}>
          <b>{T.CO1.back}</b>
          <span>{T.CO1_HELP.back}</span>
        </button>
      </div>
      <div className="actions">
        <Cancel first />
      </div>
    </Dialog>
  );
}
