import { type SubmitEvent, useId, useState } from 'react';
import {
  type Board,
  CLOCK_SPEEDS,
  type ClockCommand,
  type ClockSpeed,
  type LocalDateTime,
} from '../../../../src/contract.ts';
import type { Api } from '../../lib/api.ts';
import { countLabel, timeLabel } from '../../lib/format.ts';
import { useAction } from '../hooks.ts';
import { batchText } from '../lib/events.ts';
import { BED_SYSTEM_LABEL, speedLabel } from '../lib/labels.ts';
import { turnLink } from '../lib/preferences.ts';
import { EventForm } from './EventForm.tsx';
import { Icon } from './Icon.tsx';

/** Horas de los dos ejemplos oficiales. */
const EXAMPLE_TIMES = ['11:05', '12:00'];

type DemoApi = Pick<Api, 'controlClock' | 'controlSimulator' | 'sendEvent' | 'sendBatch'>;

interface DemoControlsProps {
  api: DemoApi;
  board: Board;
  onBoard: (board: Board) => void;
  onNewTurn: () => void;
}

function ClockControls({ api, board, onBoard }: Omit<DemoControlsProps, 'onNewTurn'>) {
  const { reloj, turno } = board;
  const { busy, error, run } = useAction();
  const [speed, setSpeed] = useState<ClockSpeed>(reloj.velocidad);
  /** Null mientras no se elija: así la hora propuesta avanza con el reloj del turno. */
  const [until, setUntil] = useState<LocalDateTime | null>(null);
  const ids = useId();
  const running = reloj.estado === 'en_marcha';
  const examples =
    turno.datos === 'oficial'
      ? EXAMPLE_TIMES.map((time) => `${reloj.inicio.slice(0, 10)}T${time}`)
      : [];

  async function send(command: ClockCommand): Promise<boolean> {
    if (busy) return false;
    return run(async () => onBoard(await api.controlClock(turno.turno_id, command)));
  }

  function changeSpeed(value: string) {
    const next = CLOCK_SPEEDS.find((option) => String(option) === value) ?? 'real';
    setSpeed(next);
    if (running) void send({ accion: 'reproducir', velocidad: next });
  }

  async function advance(event: SubmitEvent) {
    event.preventDefault();
    if (await send({ accion: 'avanzar', hasta: until ?? reloj.hora })) setUntil(null);
  }

  return (
    <div className="control-group">
      <div className="control-row">
        <button
          type="button"
          className="button button-primary"
          aria-disabled={busy}
          onClick={() =>
            send(running ? { accion: 'pausar' } : { accion: 'reproducir', velocidad: speed })
          }
        >
          <Icon name={running ? 'pause' : 'play'} />
          {running ? 'Pausar' : 'Reproducir'}
        </button>
        <label className="field field-grow" htmlFor={`${ids}-ritmo`}>
          <span>Ritmo</span>
          <select
            id={`${ids}-ritmo`}
            value={String(running ? reloj.velocidad : speed)}
            onChange={(event) => changeSpeed(event.target.value)}
          >
            {CLOCK_SPEEDS.map((option) => (
              <option key={option} value={String(option)}>
                {speedLabel(option)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <form className="control-row" onSubmit={advance}>
        <label className="field field-grow" htmlFor={`${ids}-hasta`}>
          <span>Avanzar hasta</span>
          <input
            id={`${ids}-hasta`}
            type="datetime-local"
            required
            min={reloj.hora}
            max={reloj.fin}
            // Sin corregirla mientras se escribe: al teclear «11», el primer 1 es una hora pasada.
            value={until ?? reloj.hora}
            onChange={(event) => setUntil(event.target.value)}
          />
        </label>
        <button type="submit" className="button" aria-disabled={busy}>
          Avanzar
        </button>
      </form>
      {examples.some((time) => time > reloj.hora) && (
        <div className="control-row">
          {examples.map((time) => (
            <button
              key={time}
              type="button"
              className="button"
              // Con `disabled` perdería el foco justo al usarlo.
              aria-disabled={time <= reloj.hora}
              onClick={() => time > reloj.hora && send({ accion: 'avanzar', hasta: time })}
            >
              Ir a las {time.slice(11)}
            </button>
          ))}
        </div>
      )}
      {turno.datos === 'oficial' && (
        <p className="secondary">
          {countLabel(reloj.eventos_por_reproducir, 'evento', 'eventos')} de la jornada por llegar.
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function BedControls({ api, board }: Pick<DemoControlsProps, 'api' | 'board'>) {
  const { sistema_camas, simulador, turno } = board;
  const { busy, error, run } = useAction();
  const failures = sistema_camas.fallas_seguidas;
  return (
    <div className="control-group">
      <h3>Sistema de camas</h3>
      <p>
        {BED_SYSTEM_LABEL[sistema_camas.estado]}
        {failures > 0 && `, ${countLabel(failures, 'falla seguida', 'fallas seguidas')}`}
      </p>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={simulador.caido}
        aria-disabled={busy}
        onClick={() =>
          !busy && run(() => api.controlSimulator(turno.turno_id, { caido: !simulador.caido }))
        }
      >
        <span className="switch-track" />
        Simular una caída
      </button>
      <p className="secondary">
        Semilla {simulador.semilla}. Al reproducir rápido, los segundos que tarda el sistema de
        camas equivalen a varios minutos clínicos.
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function BatchForm({ api, turnId }: { api: DemoApi; turnId: string }) {
  const { busy, error, run } = useAction();
  const [result, setResult] = useState<string | null>(null);
  const id = useId();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('archivo');
    if (busy || !(file instanceof File)) return;
    setResult(null);
    await run(async () => setResult(batchText(await api.sendBatch(turnId, await file.text()))));
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field" htmlFor={id}>
        <span>Archivo JSON Lines, un evento por línea</span>
        <input id={id} name="archivo" type="file" accept=".jsonl,.ndjson,.txt" required />
      </label>
      <button type="submit" className="button" aria-disabled={busy}>
        {busy ? 'Enviando' : 'Enviar archivo'}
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

export function DemoControls({ api, board, onBoard, onNewTurn }: DemoControlsProps) {
  const { turno, reloj } = board;
  return (
    <section className="section demo" aria-labelledby="demostracion">
      <h2 id="demostracion" tabIndex={-1}>
        Demostración
      </h2>
      <ClockControls api={api} board={board} onBoard={onBoard} />
      <BedControls api={api} board={board} />
      <details>
        <summary>Enviar un evento</summary>
        <EventForm api={api} turnId={turno.turno_id} now={reloj.hora} />
      </details>
      <details>
        <summary>Cargar un archivo de eventos</summary>
        <BatchForm api={api} turnId={turno.turno_id} />
      </details>
      <details>
        <summary>Este turno</summary>
        <p>
          Empezó el {timeLabel(reloj.inicio, '')} y dura 24 horas. Quien tenga su enlace puede
          operarlo.
        </p>
        <div className="control-row">
          <a className="button" href={turnLink(turno.turno_id)} target="_blank" rel="noreferrer">
            Abrir en otra pantalla
          </a>
          <button type="button" className="button" onClick={onNewTurn}>
            Empezar otro turno
          </button>
        </div>
      </details>
    </section>
  );
}
