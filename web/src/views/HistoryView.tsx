import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type {
  AlertView,
  HandoverResponse,
  LocalDateTime,
  LogEntryView,
  MetricsResponse,
  Origin,
  QueueRow,
} from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { EndedActions } from '../components/EndedCard.tsx';
import { ViewLink } from '../components/Header.tsx';
import { clashText, useUpToDate } from '../components/NowCard.tsx';
import {
  CategoryBadge,
  EmptyState,
  ErrorState,
  PatientCode,
  Sentence,
} from '../components/pieces.tsx';
import { MissingStepContent } from '../components/Unclear.tsx';
import { TITLE_ID, useAction, useDetail, useKeptScroll } from '../hooks.ts';
import { errorText } from '../lib/api.ts';
import { eventKeys, laterChange } from '../lib/events.ts';
import { addMinutes, clockTime, durationLabel, hourLabel, minutesBetween } from '../lib/format.ts';
import { ATTEMPT_LABEL, EVENT_LABEL, LOG_LABEL, RESULT_LABEL } from '../lib/labels.ts';
import { boxOf, type Filter } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { HISTORY_SECTIONS, type HistorySection, placeLink, type WorkView } from '../lib/view.ts';
import { useTurn } from '../turn.ts';
import { openQueueWith } from './QueueView.tsx';

/** A list that grows with the turn is asked for again this often at most. */
const REST_MS = 10_000;

function useVersion() {
  const { board, stale } = useTurn();
  // What could not be asked for while offline is asked for again when the connection is back.
  return `${board.arranque}:${board.version}:${stale}`;
}

/** «Datos de las 17:14» under everything that may not be up to date. */
function DataFoot({ children }: { children?: ReactNode }) {
  const { board, health } = useTurn();
  if (health === 'al_dia') return children;
  return T.DATA_OF(clockTime(board.reloj.hora));
}

// ---------------------------------------------------------------- Handover

const HANDOVER_MIN = 3 * 60;

function Changes({ since, setSince }: { since: LocalDateTime; setSince: (at: string) => void }) {
  const { api, board, stale } = useTurn();
  const turnId = board.turno.turno_id;
  const load = useCallback(() => api.handover(turnId, since), [api, turnId, since]);
  const { data, error, retry } = useDetail<HandoverResponse>(load, useVersion(), REST_MS);
  const [editing, setEditing] = useState(false);
  const now = board.reloj.hora;
  const rows: readonly (readonly [string, number | null, number])[] = data
    ? [
        ['En la cola', data.cola.antes, data.cola.ahora],
        ['Excedidas', data.excedidos.antes, data.excedidos.ahora],
        ['Llegadas', null, data.llegadas],
        ['Triages', null, data.triages],
        ['Pasos a box', null, data.pasos_a_box],
        ['Salidas', null, data.salidas],
      ]
    : [];
  const notes = data ? handoverNotes(data, now) : [];
  return (
    <section className="panel since" aria-labelledby="desde">
      <header>
        <h3 id="desde">{T.HI3.since(hourLabel(since, now))}</h3>
        {editing ? (
          <form
            className="line"
            onSubmit={(event) => {
              event.preventDefault();
              const at = new FormData(event.currentTarget).get('desde');
              if (typeof at === 'string' && at) setSince(at);
              setEditing(false);
            }}
          >
            <label className="visually-hidden" htmlFor="desde-hora">
              Hora
            </label>
            <input
              id="desde-hora"
              className="field"
              name="desde"
              type="datetime-local"
              ref={focusIt}
              required
              max={now}
              defaultValue={since}
            />
            <Button submit>Ver</Button>
          </form>
        ) : (
          <Button off={stale} onClick={() => setEditing(true)}>
            {T.CHANGE_HOUR}
          </Button>
        )}
      </header>
      {error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : !data ? (
        <EmptyState>{T.UI27}</EmptyState>
      ) : (
        <ul className="changes">
          {rows.map(([name, before, after]) => (
            <li key={name}>
              <span>{name}</span>
              <b>
                {before !== null && <i>{before} a</i>} {after}
              </b>
            </li>
          ))}
          {notes.map((note) => (
            <li key={note} className="wide">
              <Sentence>{note}</Sentence>
            </li>
          ))}
        </ul>
      )}
      <footer>
        <DataFoot>{T.HI3.known}</DataFoot>
      </footer>
    </section>
  );
}

/** It takes the place of the button that was pressed. */
const focusIt = (field: HTMLInputElement | null) => field?.focus();

function handoverNotes(data: HandoverResponse, now: LocalDateTime): string[] {
  const { camas_sin_respuesta, llegadas_anuladas, correcciones, anulaciones } = data;
  return [
    ...camas_sin_respuesta.map(({ desde, hasta }) =>
      T.HI4(hourLabel(desde, now), hasta && hourLabel(hasta, now)),
    ),
    ...(anulaciones > 0 ? [T.HI5.steps(anulaciones)] : []),
    ...(correcciones.total > 0 ? [T.HI5.categories(correcciones.total, correcciones.bajaron)] : []),
    ...(llegadas_anuladas.length > 0
      ? [
          T.HI5.arrivals(
            llegadas_anuladas.map(
              ({ paciente_id, hora }) => `${paciente_id}, ${hourLabel(hora, now)}`,
            ),
          ),
        ]
      : []),
  ];
}

interface OpenLine {
  text: string;
  count: number;
  detail: string;
  to: WorkView;
  filter?: Filter;
}

function useOpenLines(): OpenLine[] {
  const { board, pending } = useTurn();
  const { cola, esperando_triage, por_aclarar, en_atencion } = board;
  const c1 = cola.find((row) => row.categoria_triage === 1);
  const c2 = cola.find((row) => row.categoria_triage === 2);
  const urgent = [c1, c2].flatMap((row) =>
    row ? `${row.paciente_id}, C${row.categoria_triage}, ${durationLabel(row.espera_min)}` : [],
  );
  const worst = cola.reduce<QueueRow | null>(
    (current, row) => (row.excedido_min > (current?.excedido_min ?? 0) ? row : current),
    null,
  );
  const boxed = cola.find((row) => boxOf(row) !== null);
  const boxedText = boxed && (clashText(boxed, board) ?? T.ET18(boxOf(boxed) ?? ''));
  const waiting = cola.find(
    ({ paciente_id }) =>
      pending.pendiente_de_box.personas.includes(paciente_id) ||
      pending.por_revisar.personas.includes(paciente_id),
  );
  const untriaged = esperando_triage.toSorted((a, b) => b.espera_min - a.espera_min)[0];
  const [unclear] = por_aclarar;
  let triage = '';
  if (unclear) triage = `${unclear.paciente_id}, ${T.PANEL.unclear.toLowerCase()}`;
  else if (untriaged) {
    triage = `${untriaged.paciente_id}, ${durationLabel(untriaged.espera_min)}`;
  }
  const [oldest] = en_atencion;
  const count = (group: keyof typeof pending) => pending[group].personas.length;
  return [
    {
      text: T.UI10.urgent,
      count: count('c1_y_c2'),
      detail: urgent.join('; '),
      to: 'cola',
      filter: 'c1_y_c2',
    },
    {
      text: T.UI10.over,
      count: count('excedidos'),
      detail: worst ? `${worst.paciente_id}, +${durationLabel(worst.excedido_min)}` : '',
      to: 'cola',
      filter: 'excedidas',
    },
    {
      text: T.UI10.boxed,
      count: count('con_box'),
      detail: boxed ? `${boxed.paciente_id}, ${boxedText}` : '',
      to: 'cola',
      filter: 'con_box',
    },
    {
      text: T.UI10.pending,
      count: new Set([...pending.pendiente_de_box.personas, ...pending.por_revisar.personas]).size,
      detail: waiting?.paciente_id ?? '',
      to: 'cola',
    },
    {
      text: T.UI10.triage,
      count:
        new Set([
          ...pending.sin_triage.personas,
          ...pending.por_aclarar_urgente.personas,
          ...pending.por_aclarar.personas,
        ]).size + pending.paso_por_registrar.boxes.length,
      detail: triage,
      to: 'triage',
    },
    {
      text: T.UI10.care,
      count: count('en_atencion'),
      detail: oldest
        ? `${oldest.paciente_id}, ${oldest.box}, ${durationLabel(oldest.minutos)}`
        : '',
      to: 'boxes',
    },
    {
      text: T.UI10.unused,
      count: pending.box_sin_uso.boxes.length,
      detail: pending.box_sin_uso.boxes.join(', '),
      to: 'boxes',
    },
  ];
}

const LINK_TEXT: Readonly<Record<string, string>> = {
  cola: 'Cola',
  triage: 'Triage',
  boxes: 'Boxes',
};

function LeftOpen() {
  const nothing = useUpToDate(T.VA11, false);
  return (
    <section className="panel" aria-labelledby="queda-abierto">
      <header>
        <h3 id="queda-abierto">{T.HI3.open}</h3>
      </header>
      <ul className="scroll">
        {useOpenLines().map(({ text, count, detail, to, filter }) => (
          <li key={text} className="open">
            <b>{count}</b>
            <span>{text}</span>
            <span className="muted">
              <Sentence>{count > 0 ? detail : nothing}</Sentence>
            </span>
            <ViewLink
              className="link"
              to={placeLink(to)}
              view={to}
              aria-label={`${text}: abrir ${LINK_TEXT[to]}`}
              onPress={() => filter && count > 0 && openQueueWith(filter)}
            >
              {LINK_TEXT[to]}
            </ViewLink>
          </li>
        ))}
      </ul>
      <footer>{T.OPEN_FOOT}</footer>
    </section>
  );
}

// ---------------------------------------------------------------- A list by hour

interface LogRowProps {
  hour: LocalDateTime;
  patient: string | null;
  text: ReactNode;
  small?: string;
  end?: ReactNode;
  tone?: 'warning' | 'danger' | undefined;
  inactive?: boolean;
}

function LogRow({ hour, patient, text, small, end, tone, inactive }: LogRowProps) {
  const { board } = useTurn();
  return (
    <li data-tone={tone} data-inactive={inactive || undefined}>
      <time className="muted" dateTime={hour}>
        {hourLabel(hour, board.reloj.hora)}
      </time>
      {patient ? <PatientCode id={patient} /> : <span />}
      <span className="what">
        {text}
        {small && (
          <small>
            <Sentence>{small}</Sentence>
          </small>
        )}
      </span>
      <span className="end">{end}</span>
    </li>
  );
}

interface SectionPanelProps {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
}

function SectionPanel({ title, aside, children, foot }: SectionPanelProps) {
  return (
    <section className="panel" aria-labelledby="seccion">
      <header>
        <h3 id="seccion">{title}</h3>
        {aside}
      </header>
      {children}
      <footer>
        <DataFoot>{foot}</DataFoot>
      </footer>
    </section>
  );
}

const origin = (value: Origin | null) => value && T.SI10[value];

// ---------------------------------------------------------------- Notices

interface TurnLine {
  key: string;
  text: string;
  end: ReactNode;
  tone: 'warning' | undefined;
}

/** Notices about the turn itself. First whatever is about a C1, then these, then the rest. */
function TurnLines() {
  const { board, notices, volvio, dismissed, dismiss, open, extendHere, stale } = useTurn();
  const { hora } = board.reloj;
  const pastFact = (key: string) => (
    <>
      <Button kind="link" off={stale} onClick={() => open({ tipo: 'hecho', draft: {} })}>
        {T.BD.pastFact}
      </Button>
      <Button onClick={() => dismiss(key)}>{T.DISMISS}</Button>
    </>
  );
  const lines = notices.flatMap((notice): TurnLine[] => {
    if (notice.tipo === 'salto') {
      if (dismissed.has(notice.clave)) return [];
      const text = T.FR16(notice.desde, notice.hasta);
      return [{ key: notice.clave, text, end: pastFact(notice.clave), tone: undefined }];
    }
    if (notice.tipo === 'termina_pronto') {
      const end = (
        <Button
          off={stale}
          aria-label={T.EXTEND_NAME(notice.fin)}
          onClick={() => void extendHere()}
        >
          {T.BD.extend}
        </Button>
      );
      const text = T.TE18(notice.fin, hora);
      return [{ key: notice.clave, text, end, tone: 'warning' }];
    }
    if (notice.tipo === 'por_llenarse') {
      return [{ key: notice.tipo, text: T.TE29(notice.quedan), end: null, tone: undefined }];
    }
    const text = notice.tipo === 'lleno' ? T.RZ15 : T.TE26;
    return [{ key: notice.clave, text, end: null, tone: 'warning' }];
  });
  const hasJump = lines.some(({ key }) => key.startsWith('salto'));
  return (
    <>
      {volvio && !hasJump && (
        <LogRow hour={hora} patient={null} text={T.FR13_LINE} end={pastFact('conexion')} />
      )}
      {lines.map(({ key, text, end, tone }) => (
        <LogRow key={key} hour={hora} patient={null} text={text} end={end} tone={tone} />
      ))}
    </>
  );
}

function Notices() {
  const { board, notices, volvio } = useTurn();
  const scroller = useRef<HTMLUListElement>(null);
  useKeptScroll(scroller, 'avisos');
  const nothing = useUpToDate(T.VA10);
  const current = board.alertas.filter(({ vigente }) => vigente);
  const c1 = new Set(
    board.cola.flatMap((row) => (row.categoria_triage === 1 ? row.paciente_id : [])),
  );
  const isFirst = (alert: AlertView) =>
    alert.nivel === 1 && alert.paciente_id !== null && c1.has(alert.paciente_id);
  const missing = board.boxes.filter(({ paso_por_registrar }) => paso_por_registrar);
  const total = current.length + missing.length + notices.length + (volvio ? 1 : 0);
  const line = (alert: AlertView) => (
    <LogRow
      key={alert.alerta_id}
      hour={alert.hora}
      patient={alert.paciente_id}
      text={
        <Sentence>
          {alert.tipo === 'saturacion'
            ? `${T.HI1(hourLabel(alert.hora, board.reloj.hora))} ${alert.mensaje}`
            : alert.mensaje}
        </Sentence>
      }
      tone={alert.nivel === 1 ? 'danger' : undefined}
    />
  );
  return (
    <SectionPanel
      title={T.SECTIONS.avisos}
      aside={total > 0 && <span className="muted">{T.UI44(total)}</span>}
    >
      {total === 0 ? (
        <EmptyState>{nothing}</EmptyState>
      ) : (
        <ul className="scroll log" ref={scroller}>
          {current.filter(isFirst).map(line)}
          <TurnLines />
          {missing.map((view) => (
            <li key={view.box} className="unclear" data-tone="warning">
              <MissingStepContent view={view} />
            </li>
          ))}
          {current.filter((alert) => !isFirst(alert)).map(line)}
        </ul>
      )}
    </SectionPanel>
  );
}

// ---------------------------------------------------------------- What arrived

function Received() {
  const { board } = useTurn();
  const scroller = useRef<HTMLUListElement>(null);
  useKeptScroll(scroller, 'recibido');
  const rows = board.eventos_recientes;
  const keys = eventKeys(rows);
  return (
    <SectionPanel
      title={T.SECTIONS.recibido}
      aside={rows.length > 0 && <span className="muted">{T.UI12}</span>}
    >
      {rows.length === 0 ? (
        <EmptyState>{T.VA12}</EmptyState>
      ) : (
        <ul className="scroll log" ref={scroller}>
          {rows.map((row, index) => {
            const { evento, resultado, atrasado, motivo, conflicto, origen } = row;
            let what = EVENT_LABEL[evento.tipo];
            if (evento.tipo === 'triage') what += ` C${evento.categoria}`;
            if (evento.tipo === 'inicio_atencion') what += `, ${evento.box}`;
            const small = [
              RESULT_LABEL[resultado],
              atrasado && T.UI13_LATE,
              conflicto && T.UI17,
              motivo,
              laterChange(row),
              row.event_id,
            ];
            return (
              <LogRow
                key={keys[index]}
                hour={evento.fecha_hora}
                patient={evento.paciente_id}
                text={<Sentence>{what}</Sentence>}
                small={small.filter(Boolean).join(' · ')}
                end={origin(origen)}
                tone={resultado === 'rechazado' ? 'warning' : undefined}
              />
            );
          })}
        </ul>
      )}
    </SectionPanel>
  );
}

// ---------------------------------------------------------------- What changed

function Changed() {
  const { api, board } = useTurn();
  const turnId = board.turno.turno_id;
  const scroller = useRef<HTMLUListElement>(null);
  useKeptScroll(scroller, 'cambios');
  const load = useCallback(() => api.log(turnId, null), [api, turnId]);
  const { data, error, retry } = useDetail(load, useVersion(), REST_MS);
  /** Pages asked for by hand, older than the first one. */
  const [older, setOlder] = useState<LogEntryView[]>([]);
  const [next, setNext] = useState<number | null | undefined>(undefined);
  const more = useAction();
  const first = data?.entradas ?? [];
  const known = new Set(first.map(({ secuencia }) => secuencia));
  const oldestShown = older[0]?.secuencia;
  const newest = first.at(-1)?.secuencia;
  // The first page moves with the turn: what falls between it and the older ones is kept.
  const [bridge, setBridge] = useState<LogEntryView[]>([]);
  useEffect(() => {
    if (oldestShown === undefined) return;
    setBridge((current) => {
      const all = new Map([...current, ...first].map((entry) => [entry.secuencia, entry]));
      return [...all.values()].toSorted((a, b) => b.secuencia - a.secuencia);
    });
  }, [newest, oldestShown]);
  const rows = [...first, ...bridge, ...older].filter(
    (entry, index, all) =>
      (index < first.length || !known.has(entry.secuencia)) &&
      all.findIndex(({ secuencia }) => secuencia === entry.secuencia) === index,
  );
  const corrected = new Set(rows.map(({ corrige }) => corrige));
  const from = next === undefined ? (data?.siguiente ?? null) : next;

  async function loadMore() {
    if (from === null || more.busy) return;
    await more.run(async () => {
      const page = await api.log(turnId, from);
      if (older.length === 0) setBridge([...first]);
      setOlder((current) => [...current, ...page.entradas]);
      setNext(page.siguiente);
    });
  }

  return (
    <SectionPanel title={T.SECTIONS.cambios}>
      {error && !data ? (
        <ErrorState message={error} onRetry={retry} />
      ) : !data ? (
        <EmptyState>{T.UI27}</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>{T.VA12}</EmptyState>
      ) : (
        <ul className="scroll log" ref={scroller}>
          {rows.map((entry) => (
            <LogRow
              key={entry.secuencia}
              hour={entry.hora}
              patient={entry.paciente_id}
              text={LOG_LABEL[entry.tipo]}
              small={[
                entry.detalle,
                entry.registrada_a_las !== entry.hora &&
                  T.UI25(hourLabel(entry.registrada_a_las, board.reloj.hora)),
                corrected.has(entry.secuencia) && T.UI26,
              ]
                .filter(Boolean)
                .join(' · ')}
              end={origin(entry.origen)}
              tone={toneOf(entry)}
              inactive={corrected.has(entry.secuencia)}
            />
          ))}
          {from !== null && (
            <li className="more-rows">
              <Button off={more.busy} onClick={loadMore}>
                {T.OLDER}
              </Button>
              {more.error && <span className="err">{more.error}</span>}
            </li>
          )}
        </ul>
      )}
    </SectionPanel>
  );
}

const toneOf = ({ tipo }: LogEntryView) =>
  tipo === 'evento_rechazado' || tipo === 'anulacion' ? ('warning' as const) : undefined;

// ---------------------------------------------------------------- Metrics

const minutes = (value: number | null) => (value === null ? T.ME.none : durationLabel(value));
const seconds = (value: number | null) =>
  value === null ? T.ME.none : `${(value / 1_000).toFixed(1).replace('.', ',')} s`;

export function MetricsTables({ metrics }: { metrics: MetricsResponse }) {
  const { eventos, camas } = metrics;
  const { mediana, p95 } = camas.hasta_box_ms;
  const failed = Object.entries(camas.intentos_por_resultado).filter(
    ([result, count]) => result !== 'asignado' && count > 0,
  ) as [keyof typeof ATTEMPT_LABEL, number][];
  const facts: readonly (readonly [string, ReactNode])[] = [
    [T.ME.received, eventos.recibidos],
    [T.ME.byResult, `${eventos.aceptados}, ${eventos.duplicados}, ${eventos.rechazados}`],
    [T.ME.annulled, eventos.anulados],
    [T.ME.raised, metrics.escalamientos],
    [T.ME.saturation, metrics.alertas_saturacion],
    [T.ME.requests, camas.solicitudes],
    [T.ME.attempts, `${camas.intentos}, ${camas.reintentos}`],
    ...failed.map(([result, count]) => [T.ME.failed(ATTEMPT_LABEL[result]), count] as const),
    [T.ME.rounds, T.ME.roundsOf(camas.rondas_agotadas, camas.rondas)],
    [T.ME.oldest, minutes(camas.pendiente_mas_antiguo_min)],
    [T.ME.untilBox, mediana === null ? T.ME.none : `${seconds(mediana)}, ${seconds(p95)}`],
  ];
  const columns = [
    T.HI7.passed,
    T.HI7.over,
    T.HI7.median,
    T.HI7.p90,
    T.HI7.waiting,
    T.HI7.waitingOver,
  ];
  return (
    <>
      <table className="data">
        <caption className="visually-hidden">{T.HI7.caption}</caption>
        <thead>
          <tr>
            <th scope="col">Triage</th>
            {columns.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.esperas.map((row) => {
            const values = [
              row.atendidos,
              row.atendidos_fuera_de_objetivo,
              minutes(row.espera_mediana_min),
              minutes(row.espera_p90_min),
              row.esperando,
              row.excedidos_esperando,
            ];
            return (
              <tr key={row.categoria}>
                <th scope="row">
                  <CategoryBadge category={row.categoria} />
                </th>
                {values.map((value, index) => (
                  <td key={columns[index]} data-label={columns[index]}>
                    {value}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="facts pad">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {T.ME.help.map((text) => (
        <p key={text} className="note pad">
          {text}
        </p>
      ))}
    </>
  );
}

function Metrics() {
  const { api, board } = useTurn();
  const turnId = board.turno.turno_id;
  const load = useCallback(() => api.metrics(turnId), [api, turnId]);
  const { data, error, retry } = useDetail(load, useVersion());
  return (
    <SectionPanel title={T.HI7.caption}>
      {data ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls and has nothing to focus
        <section className="scroll" tabIndex={0} aria-label={T.SECTIONS.metricas}>
          <MetricsTables metrics={data} />
        </section>
      ) : error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : (
        <EmptyState>{T.ME.loading}</EmptyState>
      )}
    </SectionPanel>
  );
}

// ---------------------------------------------------------------- The queue at an hour

function QueueAt() {
  const { api, board, stale } = useTurn();
  const { reloj, turno } = board;
  const [cut, setCut] = useState(() => {
    const example = `${reloj.inicio.slice(0, 10)}T11:05`;
    return turno.datos === 'oficial' && reloj.hora >= example ? example : reloj.hora;
  });
  const [result, setResult] = useState<
    { cut: string; rows: QueueRow[] } | { error: string } | null
  >(null);
  const future = cut > reloj.hora;

  useEffect(() => {
    if (cut === '' || cut > reloj.hora) return;
    let current = true;
    api.queueAt(turno.turno_id, cut).then(
      ({ corte, cola }) => current && setResult({ cut: corte, rows: cola }),
      (error: unknown) => current && setResult({ error: errorText(error) }),
    );
    return () => {
      current = false;
    };
    // The past does not change while nobody asks for another hour.
  }, [api, turno.turno_id, cut, future]);

  let content: ReactNode;
  if (cut === '') content = <EmptyState>{T.CHOOSE_HOUR}</EmptyState>;
  else if (future) {
    content = <EmptyState>{T.FUTURE_CUT(hourLabel(reloj.hora, reloj.hora))}</EmptyState>;
  } else if (!result) content = <EmptyState>{T.UI27}</EmptyState>;
  else if ('error' in result) content = <ErrorState message={result.error} />;
  else if (result.rows.length === 0) content = <EmptyState>{T.VA1}</EmptyState>;
  else {
    content = (
      <div className="scroll">
        <table className="data past">
          <caption className="visually-hidden">
            {T.SECTIONS.corte}, {hourLabel(result.cut, reloj.hora)}
          </caption>
          <thead>
            <tr>
              {[T.UI7.place, T.UI7.person, T.UI7.triage, T.UI7.as, T.UI7.wait, T.OVER_BY].map(
                (name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.paciente_id}>
                <td>
                  <b>{row.posicion === 1 ? T.ET3 : row.posicion}</b>
                </td>
                <td>
                  <PatientCode id={row.paciente_id} />
                </td>
                <td>
                  <CategoryBadge category={row.categoria_triage} />
                </td>
                <td data-label={T.UI7.as}>C{row.categoria_efectiva}</td>
                <td data-label={T.UI7.wait}>{durationLabel(row.espera_min)}</td>
                <td data-label={T.OVER_BY}>
                  {row.excedido_min > 0 && (
                    <span className="over">+{durationLabel(row.excedido_min)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <SectionPanel
      title={T.SECTIONS.corte}
      aside={
        <label className="cut">
          <span className="visually-hidden">Fecha y hora</span>
          <input
            className="field"
            type="datetime-local"
            readOnly={stale}
            max={reloj.hora}
            value={cut}
            onChange={(event) => setCut(event.target.value)}
          />
        </label>
      }
    >
      {content}
    </SectionPanel>
  );
}

// ---------------------------------------------------------------- View

export function HistoryView({ section }: { section: HistorySection }) {
  const { board, ended, go } = useTurn();
  const { inicio, hora } = board.reloj;
  const [since, setSince] = useState(() => {
    const ago = addMinutes(hora, -HANDOVER_MIN);
    return minutesBetween(inicio, ago) > 0 ? ago : inicio;
  });
  return (
    <main className={section === 'relevo' ? 'body v-historial' : 'body v-hsec'}>
      <h2 id={TITLE_ID} tabIndex={-1} className="view-title">
        Historial
      </h2>
      <div className="sections">
        <nav aria-label="Secciones de Historial">
          {HISTORY_SECTIONS.map((name) => (
            <ViewLink
              key={name}
              className="button filter"
              to={placeLink('historial', name)}
              view="historial"
              section={name}
              aria-current={name === section ? 'page' : undefined}
            >
              {T.SECTIONS[name]}
            </ViewLink>
          ))}
        </nav>
        <select
          className="field select"
          aria-label="Sección de Historial"
          value={section}
          onChange={(event) => go('historial', event.target.value as HistorySection)}
        >
          {HISTORY_SECTIONS.map((name) => (
            <option key={name} value={name}>
              {T.SECTIONS[name]}
            </option>
          ))}
        </select>
        {ended && <EndedActions pastFact={false} />}
      </div>
      {section === 'relevo' && (
        <>
          <Changes since={since} setSince={setSince} />
          <LeftOpen />
        </>
      )}
      {section === 'avisos' && <Notices />}
      {section === 'recibido' && <Received />}
      {section === 'cambios' && <Changed />}
      {section === 'metricas' && <Metrics />}
      {section === 'corte' && <QueueAt />}
    </main>
  );
}
