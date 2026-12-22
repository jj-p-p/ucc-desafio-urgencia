import { Fragment, useRef } from 'react';
import type { CategoryNumber, QueueRow } from '../../../src/contract.ts';
import { useRovingRows } from '../hooks.ts';
import { actionsOf, type Mark, marksOf, type RowContext } from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { CategoryBadge, Duration, PatientCode, Sentence } from './pieces.tsx';
import { useRowAction } from './rowActions.ts';

/** «subió por espera» gives up its place on a phone: the title of the group already says it. */
const phoneMark = (mark: Mark | undefined) => (mark && mark.text !== T.ET4 ? mark : undefined);

function RowMark({ text }: { text: string }) {
  // «figuran 7 personas» loses its last word where the column is narrow.
  const [first = '', last] = text.split(' personas');
  return (
    <>
      <Sentence>{first}</Sentence>
      {last !== undefined && <span className="xl"> personas</span>}
    </>
  );
}

interface SecondActionProps {
  row: QueueRow;
  context: RowContext;
  /** What to say where there is nothing else to do. */
  fallback?: string;
}

export function SecondAction({ row, context, fallback }: SecondActionProps) {
  const { open, stale } = useTurn();
  const act = useRowAction();
  const { second } = actionsOf(row, context);
  if (!second) return fallback;
  if (second.tipo === 'intento') return second.text;
  const { llamado, paciente_id, visita } = row;
  return (
    <Button
      kind="link"
      off={stale}
      data-stop=""
      aria-label={`${second.text}, ${paciente_id}`}
      onClick={() => {
        if (second.tipo !== 'llamado') act(row, second.tipo);
        else if (llamado) open({ tipo: 'llamado', paciente: paciente_id, visita, llamado });
      }}
    >
      {second.text}
    </Button>
  );
}

export function MainAction({ row, context }: { row: QueueRow; context: RowContext }) {
  const { stale } = useTurn();
  const act = useRowAction();
  const { main } = actionsOf(row, context);
  return (
    <Button
      kind={main.plain ? 'plain' : undefined}
      off={stale}
      data-stop=""
      aria-label={`${main.text}, ${row.paciente_id}`}
      onClick={() => act(row, main.tipo)}
    >
      {main.short ? (
        <>
          <span className="long">{main.text}</span>
          <span className="short">{main.short}</span>
        </>
      ) : (
        main.text
      )}
    </Button>
  );
}

function Row({ row, context }: { row: QueueRow; context: RowContext }) {
  const [mark, ...others] = marksOf(row, context);
  const phone = phoneMark(mark);
  const left = row.objetivo_min - row.espera_min;
  return (
    <tr className="row" data-row={row.paciente_id} data-triage={row.categoria_triage}>
      <td className={row.posicion === 1 ? 'place-number next' : 'place-number muted'}>
        {row.posicion === 1 ? T.ET3 : row.posicion}
      </td>
      <th scope="row" className="who-line">
        <PatientCode id={row.paciente_id} stop />
        <CategoryBadge category={row.categoria_triage} />
        <span className="mark state-phone" data-tone={phone?.tone} aria-hidden="true">
          {phone?.short}
        </span>
      </th>
      <td className="mark" data-tone={mark?.tone}>
        {mark && <RowMark text={mark.text} />}
        {others.length > 0 && (
          <span className="visually-hidden">. {others.map(({ text }) => text).join('. ')}</span>
        )}
      </td>
      <td className="wait">
        <Duration minutes={row.espera_min} />
      </td>
      <td className="left">
        {row.excedido_min > 0 ? (
          <span className="over">
            <Icon name="clock" />
            <span>
              <span className="visually-hidden">Excedida por </span>+
              <Duration minutes={row.excedido_min} />
            </span>
          </span>
        ) : (
          row.categoria_triage !== 1 && (
            <span className="muted">
              <span className="long">{T.LEFT(left)}</span>
              <span className="short" title={T.LEFT(left)}>
                {T.ET23(row.objetivo_min)}
              </span>
            </span>
          )
        )}
      </td>
      <td className="second">
        <SecondAction row={row} context={context} />
      </td>
      <td className="cta">
        <MainAction row={row} context={context} />
      </td>
    </tr>
  );
}

interface GroupProps {
  category: CategoryNumber;
  rows: readonly QueueRow[];
}

function GroupTitle({ category, rows }: GroupProps) {
  const raised = rows.filter((row) => row.escalada).length;
  return (
    <tr className={category === 1 ? 'group first-group' : 'group'}>
      <th scope="colgroup" colSpan={7}>
        <b>{T.ET1(category, rows.length)}</b>
        {raised > 0 && (
          <>
            <span className="long">{T.ET2(category + 1, raised)}</span>
            <span className="short">{T.ET2_SHORT(category + 1, raised)}</span>
          </>
        )}
      </th>
    </tr>
  );
}

const CATEGORIES: readonly CategoryNumber[] = [1, 2, 3, 4, 5];

interface QueueTableProps {
  /** After the filter. */
  rows: readonly QueueRow[];
  context: RowContext;
}

/** In the official order. The titles count the whole queue, also with a filter. */
export function QueueTable({ rows, context }: QueueTableProps) {
  const { list } = useTurn();
  const body = useRef<HTMLTableSectionElement>(null);
  const { onKeyDown, onFocusRow } = useRovingRows(body);
  return (
    <table className="queue">
      <caption>{T.TX1}</caption>
      <thead className="visually-hidden">
        <tr>
          {[
            T.UI7.place,
            T.UI7.person,
            T.UI7.state,
            T.UI7.wait,
            'Exceso',
            'Otra acción',
            'Acción',
          ].map((title) => (
            <th key={title} scope="col">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody ref={body} data-rows onKeyDown={onKeyDown} onFocus={onFocusRow}>
        {CATEGORIES.map((category) => {
          const shown = rows.filter((row) => row.categoria_efectiva === category);
          if (shown.length === 0) return null;
          const group = list.cola.filter((row) => row.categoria_efectiva === category);
          return (
            <Fragment key={category}>
              <GroupTitle category={category} rows={group} />
              {shown.map((row) => (
                <Row key={row.paciente_id} row={row} context={context} />
              ))}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
