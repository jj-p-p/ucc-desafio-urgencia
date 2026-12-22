import { useRef } from 'react';
import type { QueueRow } from '../../../src/contract.ts';
import { HEALTH_LOOK } from '../components/Header.tsx';
import { Icon } from '../components/Icon.tsx';
import { clashText, useUpToDate } from '../components/NowCard.tsx';
import { CategoryBadge, EmptyState, Sentence, Weighed } from '../components/pieces.tsx';
import { useFit, useStripInput } from '../components/Strip.tsx';
import { TITLE_ID } from '../hooks.ts';
import { clockTime, durationLabel } from '../lib/format.ts';
import { boxOf, clashOf } from '../lib/queue.ts';
import { bedsModel, QUIET, type StripPiece, stripModel } from '../lib/strip.ts';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';

const BOXED = 2;
const AFTER = 3;

/** «ahí figura PAC-285», «falta pasar»: what to know before walking there. */
function boxState(row: QueueRow, list: ReturnType<typeof useTurn>['board']) {
  const { inside, shared } = clashOf(row, list);
  if (inside.length > 0) return { text: T.PP3(inside), clash: true };
  if (shared) return { text: `también es de ${shared}`, clash: true };
  return { text: 'falta pasar', clash: false };
}

function NextUp({ row }: { row: QueueRow | undefined }) {
  const { board } = useTurn();
  const nobody = useUpToDate(T.VA1, false);
  if (!row) {
    return (
      <section className="next-up" aria-label={T.PP2.next}>
        <div>
          <small>{T.PP2.next}</small>
          {nobody}
        </div>
      </section>
    );
  }
  const box = boxOf(row);
  const bare = row.categoria_triage === 1 && !box;
  const state = boxState(row, board);
  const waiting = row.asignacion ? 'pendiente de box' : 'falta pedir box';
  return (
    <section className="next-up" aria-label={T.PP2.next} data-tone={bare ? 'danger' : undefined}>
      <div>
        <small>{T.PP2.next}</small>
        <b>{row.paciente_id}</b>
      </div>
      <CategoryBadge category={row.categoria_triage} />
      <p>
        <strong>{box ?? durationLabel(row.espera_min)}</strong>
        {box ? (
          <span className={state.clash ? 'clash-text' : undefined}>{state.text}</span>
        ) : (
          <span className={bare ? 'bad' : undefined}>{bare ? T.ET12.c1 : waiting}</span>
        )}
      </p>
    </section>
  );
}

function RowState({ row }: { row: QueueRow }) {
  if (row.asignacion) {
    return (
      <span className="pending">
        <Icon name="bed" />
        pendiente de box
      </span>
    );
  }
  if (row.excedido_min > 0) {
    return (
      <span className="over">
        <Icon name="clock" />+{durationLabel(row.excedido_min)}
      </span>
    );
  }
  return <span className="muted">{T.LEFT(row.objetivo_min - row.espera_min)}</span>;
}

/** For three metres away and without a single control: whatever does not fit is said in a number. */
export function StaffScreen() {
  const { board, pending, health, notices, ended } = useTurn();
  const { cola, reloj, resumen, turno } = board;
  const input = useStripInput();
  const strip = stripModel({ ...input, volvio: false, health: 'al_dia' });
  const beds = bedsModel(input);
  const nobody = useUpToDate(T.VA1, false);
  const noBox = useUpToDate(T.VA8, false);
  const nobodyOver = useUpToDate(T.ET21_NONE, false);
  const [first, ...rest] = cola;
  const boxed = rest.filter((row) => boxOf(row) !== null);
  const after = rest.filter((row) => boxOf(row) === null).slice(0, AFTER);
  const shown = (first ? 1 : 0) + Math.min(BOXED, boxed.length) + after.length;
  const hour = clockTime(reloj.hora);
  const big = {
    al_dia: '',
    sin_datos: T.PP5.stale(hour),
    terminado: T.PP5.ended,
    fin_de_jornada: T.PP5.day(hour),
    en_pausa: T.PP5.paused(hour),
    no_avanza: T.PP5.frozen(hour),
  }[health];
  const ending = health === 'al_dia' && notices.find(({ tipo }) => tipo === 'termina_pronto');
  const { esperando_c3, umbral, sobre_umbral } = resumen.saturacion;
  const missing = pending.paso_por_registrar.boxes;
  // The state of the screen is said in the header, large. Here, only what it cannot deny.
  const claimed = (pieces: StripPiece[]) =>
    health === 'al_dia' ? pieces : pieces.filter(({ key }) => key !== QUIET);
  // The narrowest wording, and only the numbers if it does not fit: nobody can reach what is cut.
  const wordings = [strip.steps.at(-1)?.pieces ?? [], strip.counters]
    .map(claimed)
    .filter((pieces, index) => index === 0 || pieces.length > 0);
  const cell = useRef<HTMLDivElement>(null);
  const level = useFit(
    cell,
    wordings.map((pieces) => pieces.map(({ text }) => text.strong + text.rest).join(' ')),
  );
  const people = wordings[level] ?? [];
  const more = cola.length - shown;
  const kind = turno.datos === 'simulada' ? T.SI1 : 'Datos ficticios';
  return (
    <div className="far staff">
      <header className="header" data-health={HEALTH_LOOK[health]}>
        <div className="title">
          <h1 id={TITLE_ID} tabIndex={-1}>
            Urgencia
          </h1>
          <span>
            {T.PP1}. {kind}
          </span>
        </div>
        <span className="health" role="status">
          {big && <Icon name={health === 'en_pausa' ? 'pause' : 'alert'} />}
          {big}
        </span>
        {ending && (
          <span className="ends">
            <span className="long">{T.TE17(reloj.fin)}</span>
            <span className="short">{T.TE17_SHORT(reloj.fin)}</span>
          </span>
        )}
        <time className="clock" dateTime={reloj.hora}>
          {hour}
        </time>
      </header>
      <section className="strip" aria-label="Avisos del turno">
        <div className="people" ref={cell}>
          {people.map(({ key, text, tone, icon }) => (
            <span key={key} className="piece" data-tone={tone}>
              {icon && <Icon name={icon} />}
              <span>
                <Weighed text={text} />
              </span>
            </span>
          ))}
          {people.length === 0 && <span className="piece">{T.DATA_OF(hour)}</span>}
        </div>
        <div className="beds" data-tone={beds.tone}>
          <Icon name="bed" />
          <span>
            <Weighed text={beds.short} />
          </span>
        </div>
      </section>
      <main>
        <div className="col">
          <NextUp row={first} />
          <section className="panel" aria-labelledby="pared-box">
            <header>
              <h2 id="pared-box">{T.PP2.boxed}</h2>
              {boxed.length > BOXED && (
                <span className="muted">
                  {BOXED} de {boxed.length}
                </span>
              )}
              {missing[0] && (
                <span className="owed-note">
                  <Sentence>{T.FR14(missing[0], missing.length - 1)}</Sentence>
                </span>
              )}
            </header>
            {boxed.length === 0 ? (
              <EmptyState>{noBox}</EmptyState>
            ) : (
              <ul className="boxed">
                {boxed.slice(0, BOXED).map((row) => (
                  <li key={row.paciente_id}>
                    <span>{row.paciente_id}</span>
                    <CategoryBadge category={row.categoria_triage} />
                    <span className={clashText(row, board) ? 'in-box clash-text' : 'in-box'}>
                      <Sentence>{`${boxOf(row)}, ${boxState(row, board).text}`}</Sentence>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel" aria-labelledby="pared-despues">
            <header>
              <h2 id="pared-despues">{T.PP2.after}</h2>
            </header>
            {after.length === 0 ? (
              <EmptyState>{nobody}</EmptyState>
            ) : (
              <ul className="after">
                {after.map((row) => (
                  <li key={row.paciente_id}>
                    <span className="muted">{row.posicion}</span>
                    <b>{row.paciente_id}</b>
                    <CategoryBadge category={row.categoria_triage} />
                    <RowState row={row} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className="panel" aria-labelledby="pared-tiempos">
          <header>
            <h2 id="pared-tiempos">
              Tiempo excedido: {pending.excedidos.personas.length} de {cola.length}
            </h2>
          </header>
          <ul className="by-cat">
            {resumen.por_triage.map(({ categoria, excedidos, esperando, mas_excedida }) => {
              const worst = cola.find(({ paciente_id }) => paciente_id === mas_excedida);
              return (
                <li key={categoria}>
                  <CategoryBadge category={categoria} />
                  <div>
                    <b>
                      {excedidos} de {esperando}
                    </b>
                    <p>
                      {worst ? (
                        <>
                          {worst.paciente_id}{' '}
                          <span className="bad">+{durationLabel(worst.excedido_min)}</span>
                        </>
                      ) : (
                        nobodyOver
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
      <footer className="foot">
        <span>
          {[more > 0 && T.PP4.more(more), T.PP4.untriaged(pending.sin_triage.personas.length)]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span>{sobre_umbral && T.PP4.saturation(esperando_c3, umbral)}</span>
        <span className="muted">{!ended && T.CA5}</span>
      </footer>
    </div>
  );
}
