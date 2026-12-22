import { useId, useState } from 'react';
import { CLOCK_SPEEDS } from '../../../src/contract.ts';
import { useAction } from '../hooks.ts';
import { clockTime } from '../lib/format.ts';
import { speedLabel } from '../lib/labels.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { DemoTools } from './DemoTools.tsx';
import { Icon } from './Icon.tsx';

/** Hours of the two official examples. */
const EXAMPLE_TIMES = ['11:05', '12:00'];
/** The service keeps 15 for whoever asks for it; at that pace nobody can act. */
const SPEEDS = CLOCK_SPEEDS.filter((speed) => speed !== 15);

function clockState(board: ReturnType<typeof useTurn>['board'], ended: boolean): string {
  const { hora, estado, aviso } = board.reloj;
  if (ended || aviso === 'fin_de_jornada') return T.DE2.ended(clockTime(hora));
  return estado === 'en_marcha' ? T.DE2.running : T.DE2.paused(clockTime(hora));
}

export function PlayButton() {
  const { board, clock, stale, ended } = useTurn();
  const running = board.reloj.estado === 'en_marcha' && !ended;
  return (
    <Button
      className="play"
      off={stale || ended || clock.busy}
      onClick={() => (running ? void clock.send({ accion: 'pausar' }) : clock.play())}
    >
      <Icon name={running ? 'pause' : 'play'} />
      {running ? T.DE3.pause : T.DE3.play}
    </Button>
  );
}

function SpeedPicker() {
  const { board, clock, stale } = useTurn();
  const id = useId();
  const { estado, velocidad } = board.reloj;
  const value = estado === 'en_marcha' ? velocidad : clock.speed;
  return (
    <span className="pick">
      <label htmlFor={id} className="visually-hidden">
        {T.DE4}
      </label>
      <select
        id={id}
        className="field"
        aria-disabled={stale || undefined}
        value={String(value)}
        onChange={(event) => {
          const speed = SPEEDS.find((option) => String(option) === event.target.value);
          if (!speed || stale) return;
          clock.setSpeed(speed);
          if (estado === 'en_marcha') void clock.send({ accion: 'reproducir', velocidad: speed });
        }}
      >
        {/* A turn set at another pace says so, but cannot be set back to it. */}
        {[...new Set([...SPEEDS, value])].map((option) => (
          <option key={option} value={String(option)}>
            {speedLabel(option)}
          </option>
        ))}
      </select>
    </span>
  );
}

function ExampleTimes() {
  const { board, clock, stale, ended } = useTurn();
  const { reloj, turno } = board;
  if (turno.datos !== 'oficial') return null;
  if (reloj.aviso === 'fin_de_jornada' && !ended) {
    return (
      <Button className="after-day" off={stale || clock.busy} onClick={clock.play}>
        {T.KEEP_GOING(clockTime(reloj.hora))}
      </Button>
    );
  }
  return EXAMPLE_TIMES.map((time) => {
    const at = `${reloj.inicio.slice(0, 10)}T${time}`;
    return (
      <Button
        key={time}
        // With `disabled` it would lose the focus just when it is used.
        off={stale || clock.busy || at <= reloj.hora}
        onClick={() => void clock.send({ accion: 'avanzar', hasta: at })}
      >
        {T.DE6(time)}
      </Button>
    );
  });
}

function OutageSwitch() {
  const { api, board, stale } = useTurn();
  const { busy, run } = useAction();
  const { caido } = board.simulador;
  return (
    <Button
      role="switch"
      aria-checked={caido}
      off={busy || stale}
      onClick={() => void run(() => api.controlSimulator(board.turno.turno_id, { caido: !caido }))}
    >
      <span className="switch" aria-hidden="true" />
      {T.DE8}
    </Button>
  );
}

/** On a narrow screen everything is in «Más». */
export function DemoControls() {
  const { board, ended } = useTurn();
  return (
    <>
      <p>{clockState(board, ended)}</p>
      <div className="grid2">
        <PlayButton />
        <SpeedPicker />
        <ExampleTimes />
      </div>
      <OutageSwitch />
    </>
  );
}

/** Always at the bottom and never over the work: its panel opens upwards. */
export function DemoBar() {
  const { board, ended } = useTurn();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      {open && (
        <section
          id={id}
          className="demo-panel"
          aria-label={T.DE1}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            setOpen(false);
            document.querySelector<HTMLElement>('.demo-open')?.focus();
          }}
        >
          <DemoTools />
        </section>
      )}
      <section className="demo" aria-label={`Barra ${T.DE1}`}>
        <Button
          className="demo-open"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
        >
          {T.DE1}
          <Icon name={open ? 'down' : 'up'} />
        </Button>
        <span className="demo-state">{clockState(board, ended)}</span>
        <PlayButton />
        <SpeedPicker />
        <ExampleTimes />
        <OutageSwitch />
      </section>
    </>
  );
}
