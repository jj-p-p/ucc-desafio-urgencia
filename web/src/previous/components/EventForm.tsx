import { type SubmitEvent, useId, useState } from 'react';
import type { CategoryNumber, EventType, LocalDateTime } from '../../../../src/contract.ts';
import type { Api } from '../../lib/api.ts';
import { useAction } from '../hooks.ts';
import { type EventDraft, receiptText, toIncomingEvent } from '../lib/events.ts';
import { EVENT_LABEL } from '../lib/labels.ts';

const TYPES = Object.keys(EVENT_LABEL) as EventType[];
const CATEGORIES: readonly CategoryNumber[] = [1, 2, 3, 4, 5];
const ID_PATTERN = '[A-Za-z0-9._\\-]{1,64}';

const newEventId = () => `EV-M${Date.now().toString(36).toUpperCase()}`;

interface EventFormProps {
  api: Pick<Api, 'sendEvent'>;
  turnId: string;
  now: LocalDateTime;
}

export function EventForm({ api, turnId, now }: EventFormProps) {
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<string | null>(null);
  const ids = useId();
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

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    setResult(null);
    await run(async () => {
      const incoming = toIncomingEvent({ ...draft, fecha_hora: draft.fecha_hora || now });
      const receipt = await api.sendEvent(turnId, incoming);
      setResult(receiptText(receipt));
      // El código recién usado ya quedó registrado, también si se rechazó: corregir el evento y
      // enviarlo con el mismo sería un repetido sin efecto.
      change({ event_id: newEventId() });
      if (receipt.resultado === 'aceptado') change({ fecha_hora: '' });
    });
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field" htmlFor={`${ids}-tipo`}>
        <span>Tipo</span>
        <select
          id={`${ids}-tipo`}
          value={draft.tipo}
          onChange={(event) => change({ tipo: event.target.value as EventType })}
        >
          {TYPES.map((type) => (
            <option key={type} value={type}>
              {EVENT_LABEL[type]}
            </option>
          ))}
        </select>
      </label>
      <label className="field" htmlFor={`${ids}-paciente`}>
        <span>Paciente</span>
        <input
          id={`${ids}-paciente`}
          required
          pattern={ID_PATTERN}
          placeholder="PAC-300"
          autoComplete="off"
          value={draft.paciente_id}
          onChange={(event) => change({ paciente_id: event.target.value })}
        />
      </label>
      {draft.tipo === 'triage' && (
        <label className="field" htmlFor={`${ids}-categoria`}>
          <span>Categoría</span>
          <select
            id={`${ids}-categoria`}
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
        </label>
      )}
      {draft.tipo === 'inicio_atencion' && (
        <label className="field" htmlFor={`${ids}-box`}>
          <span>Box</span>
          <input
            id={`${ids}-box`}
            required
            pattern={ID_PATTERN}
            autoComplete="off"
            value={draft.box}
            onChange={(event) => change({ box: event.target.value })}
          />
        </label>
      )}
      <label className="field" htmlFor={`${ids}-hora`}>
        <span>Hora</span>
        <input
          id={`${ids}-hora`}
          type="datetime-local"
          required
          value={draft.fecha_hora || now}
          onChange={(event) => change({ fecha_hora: event.target.value })}
        />
      </label>
      <label className="field" htmlFor={`${ids}-id`}>
        <span>Código del evento</span>
        <input
          id={`${ids}-id`}
          required
          pattern={ID_PATTERN}
          autoComplete="off"
          value={draft.event_id}
          onChange={(event) => change({ event_id: event.target.value })}
        />
      </label>
      <button type="submit" className="button" aria-disabled={busy}>
        {busy ? 'Enviando' : 'Enviar evento'}
      </button>
      <p role="status">{result}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
