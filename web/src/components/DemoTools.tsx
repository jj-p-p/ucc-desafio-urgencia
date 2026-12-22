import { type SubmitEvent, useState } from 'react';
import type { LocalDateTime } from '../../../src/contract.ts';
import { useAction } from '../hooks.ts';
import { batchText } from '../lib/events.ts';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { EventForm } from './EventForm.tsx';
import { Field, TextField } from './fields.tsx';

function AdvanceForm() {
  const { board, clock, stale, ended } = useTurn();
  const { reloj, turno } = board;
  /** Null while nobody chooses: then the proposed hour follows the turn. */
  const [until, setUntil] = useState<LocalDateTime | null>(null);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (stale || ended) return;
    if (await clock.send({ accion: 'avanzar', hasta: until ?? reloj.hora })) setUntil(null);
  }

  return (
    <form className="tool" onSubmit={submit}>
      <h3>{T.DE5.until}</h3>
      <div className="line">
        <TextField
          label="Fecha y hora"
          type="datetime-local"
          required
          min={reloj.hora}
          max={reloj.fin}
          // Not corrected while it is typed: on the way to «11», the first 1 is a past hour.
          value={until ?? reloj.hora}
          onChange={(event) => setUntil(event.target.value)}
        />
        <Button submit off={clock.busy || stale || ended}>
          {T.DE5.go}
        </Button>
      </div>
      {clock.error && (
        <p className="err" role="alert">
          {clock.error}
        </p>
      )}
      {turno.datos === 'oficial' && <p>{T.DE7(reloj.eventos_por_reproducir)}</p>}
      <p>
        <b>{T.DE8}.</b> {T.DE9}
      </p>
      <p>{T.DE13(board.simulador.semilla)}</p>
      {turno.datos === 'simulada' && <p>{T.SI4}</p>}
    </form>
  );
}

function BatchForm() {
  const { api, board, stale, sync } = useTurn();
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<string | null>(null);
  const { turno } = board;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('archivo');
    if (busy || stale || !(file instanceof File)) return;
    setResult(null);
    await run(async () => {
      setResult(batchText(await api.sendBatch(turno.turno_id, await file.text())));
      await sync();
    });
  }

  return (
    <form className="tool" onSubmit={submit}>
      <h3>{T.DE11.title}</h3>
      <Field label={T.DE11.file}>
        {(id) => (
          <input
            id={id}
            className="field"
            name="archivo"
            type="file"
            accept=".jsonl,.ndjson,.txt"
            required
          />
        )}
      </Field>
      <Button submit off={busy || stale}>
        {busy ? T.DE12 : T.DE11.send}
      </Button>
      <p className="reply" role="status">
        {result}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {turno.datos === 'oficial' && <p className="advice">{T.DE15}</p>}
    </form>
  );
}

export function DemoTools() {
  return (
    <>
      <AdvanceForm />
      <EventForm />
      <BatchForm />
    </>
  );
}
