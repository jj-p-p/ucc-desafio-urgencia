import type { ReactNode } from 'react';
import type { QueueRow } from '../../../src/contract.ts';
import { durationLabel } from '../lib/format.ts';
import { clashOf, type Half, type HalfOrText, nowModel } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { CategoryBadge, PatientCode, Sentence } from './pieces.tsx';
import { useRowAction } from './rowActions.ts';

/** Nothing that says nobody is waiting may be read from a board that is not up to date. */
export function useUpToDate(text: string, cause = true): string {
  const { health, list } = useTurn();
  if (health === 'al_dia' && list.turno.registros.estado !== 'lleno') return text;
  return T.DATA_OF(list.reloj.hora.slice(11)) + (cause ? T.CAUSE[health] : '');
}

/** Who else appears in the box of this person, before anybody walks there. */
export function clashText(row: QueueRow, list: ReturnType<typeof useTurn>['list']): string | null {
  const box = row.asignacion?.estado === 'asignado' ? row.asignacion.box : null;
  if (!box) return null;
  const { inside, shared } = clashOf(row, list);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  if (inside.length > 0) return capital(T.ET10_SHORT(box, inside));
  return shared ? T.ET17(box, shared) : null;
}

interface HalfProps {
  half: HalfOrText;
  /** «y 3 más» opens the filter of those with a box. */
  onMore?: (() => void) | undefined;
}

function PersonHalf({ half, onMore }: { half: Half; onMore?: HalfProps['onMore'] }) {
  const { list, stale } = useTurn();
  const act = useRowAction();
  const { row, main, second, title, tone, primary, more = 0 } = half;
  const clash = clashText(row, list);
  const moreLink = more > 0 && onMore && (
    <Button kind="link" onClick={onMore}>
      {T.ET11_MORE(more)}
    </Button>
  );
  return (
    <div className={clash ? 'half clash' : 'half'} data-card={row.paciente_id}>
      <h3 data-tone={tone}>
        <span className="label-text">{title}</span>
        {clash && <span className="short clash-text">{clash}</span>}
        <span className="long">{moreLink}</span>
      </h3>
      <div className="who">
        <PatientCode id={row.paciente_id} />
        <CategoryBadge category={row.categoria_triage} />
        <span className="short more-link">{moreLink}</span>
      </div>
      <p>
        {row.posicion === 1 ? (
          <span className="next">{T.ET3}. </span>
        ) : (
          `${T.UI7.place} ${row.posicion}. `
        )}
        {durationLabel(row.espera_min)}
        {clash && (
          <>
            . <span className="clash-text">{clash}</span>
          </>
        )}
      </p>
      <div className="do">
        <Button
          kind={primary ? 'primary' : undefined}
          off={stale}
          data-main={primary ? '' : undefined}
          onClick={() => act(row, main.tipo)}
        >
          {main.text}
        </Button>
        {second && (
          <Button kind="link" off={stale} onClick={() => act(row, second.tipo)}>
            {second.text}
          </Button>
        )}
      </div>
    </div>
  );
}

export function HalfView({ half, onMore }: HalfProps) {
  const text = useUpToDate(
    'none' in half ? { sin_box: T.VA8, todos_con_box: T.VA9, nadie: T.VA1 }[half.none] : '',
  );
  if ('row' in half) return <PersonHalf half={half} onMore={onMore} />;
  return (
    <div className="half">
      <h3>{half.title}</h3>
      <div className="none">{text}</div>
    </div>
  );
}

/** The refusal of what was just tried, once, in the place of the second half. */
function Refusal({ message }: { message: string }) {
  const { refuse } = useTurn();
  return (
    <div className="half refusal" role="alert">
      <p>
        <Sentence>{message}</Sentence>
      </p>
      <Button kind="link" onClick={() => refuse(null)}>
        {T.BD.close}
      </Button>
    </div>
  );
}

export function MissingStep({ box }: { box: string }) {
  const { board, open, stale } = useTurn();
  const step = board.boxes.find((candidate) => candidate.box === box)?.paso_por_registrar;
  return (
    <div className="half">
      <h3>
        <Sentence>{T.FR14(box, 0)}</Sentence>
      </h3>
      <div className="none do-wide">
        <Button
          kind="primary"
          off={stale}
          data-main=""
          onClick={() =>
            open({
              tipo: 'hecho',
              draft: { hecho: 'atencion', box, ...(step && { hora: step.hora }) },
            })
          }
        >
          {T.BD.whoEntered}
        </Button>
      </div>
    </div>
  );
}

interface NowCardProps {
  onMore: () => void;
  narrow: boolean;
}

/** «Qué hago ahora»: the only filled button of the view, always in the same place. */
export function NowCard({ onMore, narrow }: NowCardProps) {
  const { list, listPending, refusal } = useTurn();
  const { first, second, missing } = nowModel(list, listPending);
  const alone = list.turno.decide === 'simulacion';
  let rest: ReactNode = <HalfView half={second} onMore={onMore} />;
  if (missing) rest = <MissingStep box={missing.box} />;
  if (refusal) rest = <Refusal message={refusal} />;
  if (narrow) {
    const hasPrimary = 'row' in first && first.primary;
    return (
      <section className="now" aria-label="Qué hago ahora">
        {refusal || (missing && !hasPrimary) ? rest : <HalfView half={first} onMore={onMore} />}
      </section>
    );
  }
  return (
    <section className="now" aria-label="Qué hago ahora">
      <HalfView half={first} onMore={onMore} />
      {rest}
      <footer>{alone ? T.SI2.simulacion : list.cola.length > 0 && T.ET13}</footer>
    </section>
  );
}
