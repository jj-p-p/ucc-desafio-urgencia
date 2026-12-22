import { type RefObject, useEffect, useRef, useState } from 'react';
import type { Board, QueueRow } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { EndedCard } from '../components/EndedCard.tsx';
import { ViewLink } from '../components/Header.tsx';
import { HeldNotice } from '../components/HeldNotice.tsx';
import { NowCard, useUpToDate } from '../components/NowCard.tsx';
import { EmptyState } from '../components/pieces.tsx';
import { QueueTable } from '../components/QueueTable.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { CategoryChips, WaitTimes } from '../components/WaitTimes.tsx';
import { TITLE_ID, useKeptScroll, useNarrow } from '../hooks.ts';
import { clockTime, minutesBetween } from '../lib/format.ts';
import { type Filter, filterRows } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { placeLink } from '../lib/view.ts';
import { useTurn } from '../turn.ts';

// ---------------------------------------------------------------- What stays out of sight

interface Hidden {
  total: number;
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
  return { total: hidden.length, urgent: urgent.length, first: urgent[0]?.paciente_id ?? null };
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

/** The filter of a link from another view: «C1 y C2» or «Con box» of what is left open. */
let nextFilter: Filter | null = null;
export function openQueueWith(filter: Filter) {
  nextFilter = filter;
}

export function QueueView() {
  const turn = useTurn();
  const { list, listPending, listProps, ended, receipt, held, refused } = turn;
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
  const count = (group: 'con_box' | 'c1_y_c2') => listPending[group].personas.length;
  const total = list.cola.length;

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
    c1_y_c2: 'C1 y C2 de triage',
    excedidas: 'excedidas',
  };
  const chip = (value: Filter, text: string) => (
    <Button
      className="filter"
      aria-pressed={filter === value}
      onClick={() => choose(filter === value ? 'toda' : value)}
    >
      {text}
    </Button>
  );
  const context = { board: list, ended, refused };
  return (
    <main className="body v-cola">
      <h2 id={TITLE_ID} tabIndex={-1} className="view-title">
        Cola
      </h2>
      {narrow && (ended ? <EndedCard /> : <NowCard narrow onMore={() => choose('con_box')} />)}
      <section className="panel" aria-label="Personas en la cola" {...listProps}>
        <header>
          {chip('toda', T.ET14.all(total))}
          {chip('con_box', T.ET14.boxed(count('con_box')))}
          {chip('c1_y_c2', T.UI6.urgent(count('c1_y_c2')))}
          <span className="result muted">{T.CA5}</span>
          <span className="held">
            <HeldNotice />
          </span>
        </header>
        <ProgressLine board={list} />
        {total === 0 ? (
          <EmptyQueue board={list} />
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: a scrolling region of the panel
          <div className="scroll" ref={scroller} role="region" aria-label="Lista de la cola">
            {narrow && <CategoryChips filter={filter} onFilter={choose} />}
            {rows.length === 0 ? (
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
        <footer
          className="tail"
          data-held={held > 0 || undefined}
          data-done={receipt ? '' : undefined}
        >
          <span className="held-foot">
            <HeldNotice />
          </span>
          <span className="tx3 count-hidden">
            {filter === 'toda' ? (
              <>
                <span>
                  {T.TX3.out} <b>{hidden.total}</b>. <span className="long">{T.TX3.urgent}</span>
                  <span className="short">C1 y C2:</span> <b>{hidden.urgent}</b>.{' '}
                </span>
                {hidden.urgent > 0 && (
                  <Button kind="link" onClick={showFirst}>
                    {T.TX3_GO}
                  </Button>
                )}
              </>
            ) : (
              <>
                <span>
                  {T.TX2(
                    rows.length,
                    total,
                    typeof filter === 'number' ? T.TX2_TRIAGE(filter) : filterText[filter],
                  )}{' '}
                </span>
                <Button kind="link" onClick={() => choose('toda')}>
                  {T.TX2_CLEAR}
                </Button>
              </>
            )}
          </span>
          <span className="done-slot" role="status">
            <ReceiptLine />
          </span>
        </footer>
      </section>
      {!narrow && (
        <aside aria-label="Qué hacer y tiempos">
          {ended ? <EndedCard /> : <NowCard narrow={false} onMore={() => choose('con_box')} />}
          <WaitTimes filter={filter} onFilter={choose} />
        </aside>
      )}
    </main>
  );
}
