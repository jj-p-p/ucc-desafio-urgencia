import type { ComponentProps, ReactNode } from 'react';
import { useNow } from '../hooks.ts';
import { clockTime, dateLabel } from '../lib/format.ts';
import { type Health, STALE_MS } from '../lib/health.ts';
import { speedLabel } from '../lib/labels.ts';
import { triageCount } from '../lib/pending.ts';
import * as T from '../lib/texts.ts';
import {
  type HistorySection,
  placeLink,
  VIEW_NAME,
  type View,
  WORK_VIEWS,
  type WorkView,
} from '../lib/view.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Urgent } from './Urgent.tsx';

interface ViewLinkProps extends ComponentProps<'a'> {
  to: string;
  view: View;
  section?: HistorySection | undefined;
  /** Just before going, in this same tab. */
  onPress?: () => void;
}

/** A real link, so it can be opened in another tab; a plain click does not load the page again. */
export function ViewLink({ to, view, section, onPress, ...rest }: ViewLinkProps) {
  const { go } = useTurn();
  return (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        onPress?.();
        go(view, section);
      }}
    />
  );
}

/** The look of the header follows what the screen can claim. */
export const HEALTH_LOOK: Readonly<Record<Health, 'ok' | 'paused' | 'stale' | 'ended'>> = {
  al_dia: 'ok',
  sin_datos: 'stale',
  terminado: 'ended',
  fin_de_jornada: 'paused',
  en_pausa: 'paused',
  no_avanza: 'paused',
};

/** «Hora real · 37 s»: seconds that stop moving show a page that froze. */
function Seconds() {
  const { heard } = useTurn();
  const now = useNow();
  if (now - heard.at >= STALE_MS) return null;
  const seconds = Math.floor((now - heard.hourSince) / 1_000) % 60;
  return <span aria-hidden="true"> · {String(Math.max(0, seconds)).padStart(2, '0')}</span>;
}

function ClockState() {
  const { board, health, notices } = useTurn();
  const { velocidad } = board.reloj;
  const ending = notices.find(({ tipo }) => tipo === 'termina_pronto');
  if (health === 'al_dia' && ending) {
    return (
      <span className="clock-state" data-tone="warning" aria-hidden="true">
        <span className="long">{T.TE17(board.reloj.fin)}</span>
        <span className="short">{T.TE17_SHORT(board.reloj.fin)}</span>
      </span>
    );
  }
  const mark = {
    al_dia: velocidad === 'real' ? T.CLOCK_MARK.real : speedLabel(velocidad),
    sin_datos: T.CLOCK_MARK.stale,
    terminado: T.CLOCK_MARK.ended,
    fin_de_jornada: T.CLOCK_MARK.ended,
    en_pausa: T.CLOCK_MARK.paused,
    no_avanza: T.CLOCK_MARK.frozen,
  }[health];
  return (
    <span className="clock-state">
      {mark}
      {health === 'al_dia' && velocidad === 'real' && <Seconds />}
    </span>
  );
}

/** People who wait for something that is done in that tab. */
export function useTabCounts(): Record<WorkView, number> {
  const { pending } = useTurn();
  return {
    cola: pending.c1_esperando.personas.length,
    triage: triageCount(pending),
    boxes: 0,
    historial: 0,
  };
}

const TAB_ICON: Readonly<Record<WorkView, IconName>> = {
  cola: 'list',
  triage: 'door',
  boxes: 'bed',
  historial: 'book',
};

const COUNT_NAME: Readonly<Record<WorkView, string>> = {
  cola: 'C1 esperando',
  triage: 'por atender en Triage',
  boxes: '',
  historial: '',
};

export function Tabs({ current, className }: { current: View; className: string }) {
  const counts = useTabCounts();
  const bottom = className === 'bottom';
  return (
    <nav className={className} aria-label={bottom ? 'Vistas, abajo' : 'Vistas'}>
      {WORK_VIEWS.map((view) => {
        const count = counts[view] > 0 && (
          <span className="count">
            {counts[view]}
            <span className="visually-hidden"> {COUNT_NAME[view]}</span>
          </span>
        );
        return (
          <ViewLink
            key={view}
            to={placeLink(view)}
            view={view}
            aria-current={view === current ? 'page' : undefined}
          >
            {bottom && <Icon name={TAB_ICON[view]} />}
            {bottom && count}
            <span>{VIEW_NAME[view]}</span>
            {!bottom && count}
          </ViewLink>
        );
      })}
    </nav>
  );
}

export function Brand({ children }: { children: ReactNode }) {
  return (
    <div className="title">
      <h1>Urgencia</h1>
      <span>{children}</span>
    </div>
  );
}

export const isSimulated = (kind: string) => kind === 'simulada';

export function Header({ current }: { current: View }) {
  const { board, health, open, notices } = useTurn();
  const ending = health === 'al_dia' && notices.some(({ tipo }) => tipo === 'termina_pronto');
  const { reloj, turno } = board;
  return (
    <header className="header" data-health={HEALTH_LOOK[health]}>
      <Brand>
        {isSimulated(turno.datos) ? T.SI1 : T.SI3}
        <span className="turn-date"> · {dateLabel(reloj.hora)}</span>
      </Brand>
      <Tabs current={current} className="tabs" />
      <Urgent />
      <Button
        kind="bare"
        className="time"
        aria-haspopup="dialog"
        onClick={() => open({ tipo: 'turno' })}
      >
        <time className="clock" dateTime={reloj.hora}>
          {clockTime(reloj.hora)}
        </time>
        <ClockState />
        <span className="visually-hidden">
          . {ending ? T.TE17_NAME(reloj.fin) : `Abrir ${T.DE14.title}`}
        </span>
      </Button>
      <Button
        kind="bare"
        className="more"
        aria-label={T.UI1.more}
        aria-haspopup="dialog"
        onClick={() => open({ tipo: 'mas' })}
      >
        <Icon name="more" />
        <span className="more-text">{T.UI1.more}</span>
      </Button>
    </header>
  );
}
