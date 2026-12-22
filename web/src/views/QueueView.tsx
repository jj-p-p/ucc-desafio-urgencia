import { type RefObject, useEffect, useRef, useState } from 'react';
import type { Board, QueueRow } from '../../../src/contract.ts';
import { BoxTiles } from '../components/BoxTiles.tsx';
import { Button } from '../components/Button.tsx';
import { EndedCard } from '../components/EndedCard.tsx';
import { ViewLink } from '../components/Header.tsx';
import { HeldNotice } from '../components/HeldNotice.tsx';
import { Icon } from '../components/Icon.tsx';
import { EmptyState } from '../components/pieces.tsx';
import { QueueTable } from '../components/QueueTable.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { Refusal } from '../components/Refusal.tsx';
import { useUpToDate } from '../components/state.ts';
import { categoryDetail, WaitTimes } from '../components/WaitTimes.tsx';
import { TITLE_ID, useKeptScroll, useNarrow } from '../hooks.ts';
import { clockTime, minutesBetween } from '../lib/format.ts';
import { type Filter, filterRows } from '../lib/queue.ts';
import { RECONNECTED } from '../lib/strip.ts';
import * as T from '../lib/texts.ts';
import { placeLink } from '../lib/view.ts';
import { useTurn } from '../turn.ts';

// ---------------------------------------------------------------- What stays out of sight

interface Hidden {
  urgent: number;
  first: string | null;
}

/** Who is not completely visible, by the scroll or by a filter. */
function useHidden(scroller: RefObject<HTMLElement | null>, rows: readonly QueueRow[]): Hidden {
  const [visible, setVisible] = useState<ReadonlySet<string> | null>(null);

  // Measured after every render: rows change with each board.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      const { top, bottom } = element.getBoundingClientRect();
      const title = element.querySelector('.group:not(.first-group)')?.clientHeight ?? 0;
      const seen = [...element.querySelectorAll<HTMLElement>('[data-row]')].flatMap((row) => {
        const box = row.getBoundingClientRect();
        const complete = box.top >= top + title - 1 && box.bottom <= bottom + 1;
        return complete && row.dataset.row ? [row.dataset.row] : [];
      });
      setVisible((current) =>
        current && current.size === seen.length && seen.every((code) => current.has(code))
          ? current
          : new Set(seen),
      );
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(later);
    observer.observe(element);
    element.addEventListener('scroll', later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener('scroll', later);
    };
  });

  const hidden = visible ? rows.filter(({ paciente_id }) => !visible.has(paciente_id)) : [];
  const urgent = hidden.filter((row) => row.categoria_triage <= 2);
  return { urgent: urgent.length, first: urgent[0]?.paciente_id ?? null };
}

// ---------------------------------------------------------------- Empty

function EmptyQueue({ board }: { board: Board }) {
  const { clock, stale } = useTurn();
  const nobody = useUpToDate(T.VA1);
  const { reloj, turno, por_aclarar, esperando_triage } = board;
  const notStarted = turno.datos === 'oficial' && reloj.hora === reloj.inicio;
  if (notStarted) {
    const example = `${reloj.inicio.slice(0, 10)}T11:05`;
    return (
      <EmptyState>
        <b>{T.VA3(clockTime(reloj.inicio))}</b>
        <Button off={stale || clock.busy} onClick={clock.play}>
          {T.DE3.play}
        </Button>
        <Button
          off={stale || clock.busy}
          onClick={() => clock.send({ accion: 'avanzar', hasta: example })}
        >
          {T.DE6('11:05')}
        </Button>
      </EmptyState>
    );
  }
  const elsewhere = [
    por_aclarar.length > 0 && T.VA2.unclear(por_aclarar.length),
    esperando_triage.length > 0 && T.VA2.untriaged(esperando_triage.length),
  ].filter(Boolean);
  return (
    <EmptyState>
      <b>{nobody}</b>
      {elsewhere.length > 0 && (
        <ViewLink className="link" to={placeLink('triage')} view="triage">
          {elsewhere.join(' · ')}
        </ViewLink>
      )}
    </EmptyState>
  );
}

// ---------------------------------------------------------------- Why the waits grow

const LONG_WITHOUT_STEPS_MIN = 60;

/** The last hour somebody went to a box, or null if this board cannot know it. */
function lastStep({ en_atencion, eventos_recientes, reloj }: Board): string | null {
  const steps = [
    ...en_atencion.map(({ desde }) => desde),
    ...eventos_recientes.flatMap(({ evento, vigente }) =>
      evento.tipo === 'inicio_atencion' && vigente.aceptado ? [evento.fecha_hora] : [],
    ),
  ].toSorted();
  const last = steps.at(-1);
  if (last) return last;
  return eventos_recientes.length < 50 ? reloj.inicio : null;
}

/** A single line over the table, about the simulation or the example day. */
function ProgressLine({ board }: { board: Board }) {
  const { clock, stale, ended } = useTurn();
  const { reloj, turno, cola, boxes } = board;
  if (ended || cola.length === 0) return null;
  if (reloj.aviso === 'sin_pasos') {
    const empty = boxes.filter(({ en_atencion }) => en_atencion.length === 0).length;
    return (
      <p className="over-table" data-tone="warning">
        <span>{T.SI7(cola.length, empty)}</span>
        <Button kind="link" off={stale || clock.busy} onClick={clock.play}>
          {T.DE3.play}
        </Button>
      </p>
    );
  }
  const last = lastStep(board);
  if (!last) return null;
  const script = reloj.ultimo_evento_guion;
  if (turno.datos === 'oficial' && script && reloj.hora > script && last <= script) {
    return (
      <p className="over-table">
        <span>{T.SI9(clockTime(script))}</span>
      </p>
    );
  }
  if (turno.decide === 'persona' && minutesBetween(last, reloj.hora) >= LONG_WITHOUT_STEPS_MIN) {
    return (
      <p className="over-table">
        <span>{T.SI8(clockTime(last))}</span>
      </p>
    );
  }
  return null;
}

// ---------------------------------------------------------------- View

/** Whatever happened while nobody looked can be registered now, or dismissed. */
function useAsked(): { key: string; text: string } | null {
  const { notices, dismissed, volvio } = useTurn();
  const jump = notices.find((notice) => notice.tipo === 'salto');
  if (jump && !dismissed.has(jump.clave)) {
    return { key: jump.clave, text: T.FR16(jump.desde, jump.hasta) };
  }
  return volvio ? { key: RECONNECTED, text: T.FR13 } : null;
}

/** The filter of a link from another view: «C1 y C2» or «Con box» of what is left open. */
let nextFilter: Filter | null = null;
export function openQueueWith(filter: Filter) {
  nextFilter = filter;
}

/** The box of the row under the pointer or with the focus, to find it at once beside the queue. */
function useLitBox() {
  const [lit, setLit] = useState<string | null>(null);
  const follow = ({ target }: { target: EventTarget }) =>
    setLit((target as Element).closest<HTMLElement>('[data-row]')?.dataset.box ?? null);
  const off = () => setLit(null);
  return { lit, litProps: { onMouseOver: follow, onFocusCapture: follow, onMouseLeave: off } };
}

export function QueueView() {
  const turn = useTurn();
  const { board, list, listPending, listProps, ended, held, refusal, receipt, refused } = turn;
  const { stale, dismiss, open } = turn;
  const [filter, setFilter] = useState<Filter>(() => {
    const asked = nextFilter ?? 'toda';
    nextFilter = null;
    return asked;
  });
  const narrow = useNarrow();
  const scroller = useRef<HTMLDivElement>(null);
  const rows = filterRows(list.cola, filter, listPending);
  useKeptScroll(scroller, 'cola');
  const hidden = useHidden(scroller, list.cola);
  const { lit, litProps } = useLitBox();
  const total = list.cola.length;
  const group = list.resumen.por_triage.find(({ categoria }) => categoria === filter);
  const nobody = total === 0 && turn.done.length === 0;

  function choose(next: Filter) {
    setFilter(next);
    scroller.current?.scrollTo({ top: 0 });
  }

  function showFirst() {
    const code = hidden.first;
    if (!code) return;
    setFilter('toda');
    // After the filter is gone the row exists.
    requestAnimationFrame(() => {
      const row = scroller.current?.querySelector(`[data-row="${CSS.escape(code)}"]`);
      row?.scrollIntoView({ block: 'nearest' });
      row?.querySelector<HTMLElement>('[data-code]')?.focus();
    });
  }

  const filterText = {
    toda: '',
    con_box: T.ET11.toLowerCase(),
    c1_y_c2: 'C1 y C2',
    excedidas: 'atrasadas',
  };
  // Who is in each box is always the last known: no button may promise a box in use.
  const context = { board: { ...list, boxes: board.boxes }, ended, refused };
  const asked = useAsked();
  const answered = refusal !== null || held > 0 || (receipt !== null && !receipt.quiet);
  const down = board.sistema_camas.estado === 'caido' && !ended && total > 0;
  // One thing at a time, the most recent answer first.
  let idle: 'filter' | 'asked' | 'down' | 'below' | null = null;
  if (!answered) {
    if (filter !== 'toda') idle = 'filter';
    else if (asked) idle = 'asked';
    else if (down) idle = 'down';
    else if (hidden.urgent > 0) idle = 'below';
  }
  return (
    <main className="body v-cola">
      <h2 id={TITLE_ID} tabIndex={-1} className="visually-hidden">
        Cola
      </h2>
      {ended && <EndedCard className="wide" />}
      <section className="panel" aria-label="Personas en la cola" {...listProps}>
        <header>
          <span className="label">{T.LATE_TITLE}</span>
          <WaitTimes filter={filter} onFilter={choose} />
          <button type="button" className="fix" popoverTarget="orden" aria-label={T.ORDER_HELP}>
            <Icon name="question" />
          </button>
          <div id="orden" popover="auto" className="help">
            <b>{T.ORDER_HELP}</b>
            <p>{T.TX1}</p>
          </div>
        </header>
        <ProgressLine board={list} />
        {nobody ? (
          <EmptyQueue board={list} />
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: a scrolling region of the panel
          <div
            className="scroll"
            ref={scroller}
            role="region"
            aria-label="Lista de la cola"
            {...litProps}
          >
            {rows.length === 0 && turn.done.length === 0 ? (
              <EmptyState>
                {typeof filter === 'number'
                  ? T.VA4(
                      filter,
                      list.por_aclarar.filter(({ categoria }) => categoria === filter).length,
                    )
                  : T.VA11}
              </EmptyState>
            ) : (
              <QueueTable rows={rows} context={context} />
            )}
          </div>
        )}
        <footer className="tail" data-said={answered || idle !== null || undefined}>
          <Refusal />
          <HeldNotice />
          {idle === 'filter' && (
            <>
              <span>
                {T.TX2(
                  rows.length,
                  total,
                  typeof filter === 'number' ? `C${filter}` : filterText[filter],
                )}{' '}
                {group && categoryDetail(list, group)}
              </span>
              <Button kind="link" onClick={() => choose('toda')}>
                {T.TX2_CLEAR}
              </Button>
            </>
          )}
          <span className="done-slot" role="status">
            <ReceiptLine />
          </span>
          {idle === 'asked' && asked && (
            <>
              <span>{asked.text}</span>
              <Button
                kind="link"
                off={stale}
                onClick={() => {
                  dismiss(asked.key);
                  open({ tipo: 'hecho', draft: {} });
                }}
              >
                {T.BD.pastFact}
              </Button>
              <button
                type="button"
                className="fix"
                aria-label="Descartar aviso"
                onClick={() => dismiss(asked.key)}
              >
                <Icon name="close" />
              </button>
            </>
          )}
          {idle === 'down' && <span className="pending">{T.BEDS_DOWN}</span>}
          {idle === 'below' && (
            <span className="count-hidden">
              {T.TX3} <b>{hidden.urgent}</b>{' '}
              <Button kind="link" onClick={showFirst}>
                {T.TX3_GO}
              </Button>
            </span>
          )}
        </footer>
      </section>
      {!narrow && <BoxTiles lit={lit} />}
    </main>
  );
}
