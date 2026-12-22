import { type SubmitEvent, useState } from 'react';
import type { CategoryNumber, EventType, LocalDateTime } from '../../../src/contract.ts';
import { useAction } from '../hooks.ts';
import { type EventDraft, receiptText, toIncomingEvent } from '../lib/events.ts';
import { clockTime, minutesBetween } from '../lib/format.ts';
import { EVENT_LABEL } from '../lib/labels.ts';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { CATEGORIES, Field, ID_PATTERN, TextField } from './fields.tsx';

const TYPES = Object.keys(EVENT_LABEL) as EventType[];
/** In an empty turn a later event moves the clock for everybody. */
const JUMP_MIN = 15;

const newEventId = () => `EV-M${Date.now().toString(36).toUpperCase()}`;

export function EventForm() {
  const { api, board, stale, sync } = useTurn();
  const now = board.reloj.hora;
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<string | null>(null);
  /** The hour that would move the turn, until somebody says yes. */
  const [ahead, setAhead] = useState<LocalDateTime | null>(null);
  const [draft, setDraft] = useState<EventDraft>(() => ({
    event_id: newEventId(),
    paciente_id: '',
    tipo: 'llegada',
    // Vacía mientras no se elija: así la hora propuesta avanza con el reloj del turno.
    fecha_hora: '',
    categoria: 3,
    box: 'BOX-1',
  }));
  // Parte de lo último escrito: la respuesta puede llegar mientras se prepara el evento siguiente.
  const change = (part: Partial<EventDraft>) => setDraft((current) => ({ ...current, ...part }));

  async function send(at: LocalDateTime) {
    setResult(null);
    setAhead(null);
    await run(async () => {
      const incoming = toIncomingEvent({ ...draft, fecha_hora: at });
      const receipt = await api.sendEvent(board.turno.turno_id, incoming);
      const after = await sync();
      const moved = board.turno.datos === 'vacio' && after && after.reloj.hora > now;
      setResult(
        [
          receiptText(receipt, incoming, (after ?? board).eventos_recientes),
          moved && minutesBetween(now, after.reloj.hora) > JUMP_MIN
            ? T.RC19(clockTime(now), clockTime(after.reloj.hora))
            : '',
        ]
          .join(' ')
          .trim(),
      );
      // El código recién usado ya quedó registrado, también si se rechazó: corregir el evento y
      // enviarlo con el mismo sería un repetido sin efecto.
      change({ event_id: newEventId() });
      if (receipt.resultado === 'aceptado') change({ fecha_hora: '' });
    });
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || stale) return;
    const at = draft.fecha_hora || now;
    if (board.turno.datos === 'vacio' && minutesBetween(now, at) > JUMP_MIN) setAhead(at);
    else void send(at);
  }

  return (
    <form className="tool" onSubmit={submit}>
      <h3>{T.DE10.title}</h3>
      <div className="grid2">
        <Field label="Tipo">
          {(id) => (
            <select
              id={id}
              className="field"
              value={draft.tipo}
              onChange={(event) => change({ tipo: event.target.value as EventType })}
            >
              {TYPES.map((type) => (
                <option key={type} value={type}>
                  {EVENT_LABEL[type]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <TextField
          label="Paciente"
          required
          pattern={ID_PATTERN}
          placeholder="PAC-300"
          autoComplete="off"
          value={draft.paciente_id}
          onChange={(event) => change({ paciente_id: event.target.value })}
        />
        {draft.tipo === 'triage' && (
          <Field label="Categoría">
            {(id) => (
              <select
                id={id}
                className="field"
                value={draft.categoria}
                onChange={(event) =>
                  change({ categoria: Number(event.target.value) as CategoryNumber })
                }
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    C{category}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {draft.tipo === 'inicio_atencion' && (
          <TextField
            label="Box"
            required
            pattern={ID_PATTERN}
            autoComplete="off"
            value={draft.box}
            onChange={(event) => change({ box: event.target.value })}
          />
        )}
        <TextField
          label="Hora"
          type="datetime-local"
          required
          value={draft.fecha_hora || now}
          onChange={(event) => {
            setAhead(null);
            change({ fecha_hora: event.target.value });
          }}
        />
        <TextField
          label="Código del evento"
          required
          pattern={ID_PATTERN}
          autoComplete="off"
          value={draft.event_id}
          onChange={(event) => change({ event_id: event.target.value })}
        />
      </div>
      {ahead ? (
        <div className="ask" role="alert">
          <p>{T.CF16.text(clockTime(now), clockTime(ahead), minutesBetween(now, ahead))}</p>
          <div className="line">
            <Button onClick={() => setAhead(null)}>{T.CF16.fix}</Button>
            <Button off={busy || stale} onClick={() => void send(ahead)}>
              {T.CF16.go}
            </Button>
          </div>
        </div>
      ) : (
        <Button submit off={busy || stale}>
          {busy ? T.DE12 : T.DE10.send}
        </Button>
      )}
      <p className="reply" role="status">
        {result}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
