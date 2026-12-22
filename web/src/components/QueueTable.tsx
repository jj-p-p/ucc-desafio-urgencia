import { Fragment, useRef } from 'react';
import type { CategoryNumber, QueueRow } from '../../../src/contract.ts';
import { useRovingRows } from '../hooks.ts';
import { durationLabel } from '../lib/format.ts';
import {
  actionOf,
  type Done,
  marksOf,
  needsReason,
  type RowAction,
  type RowContext,
  type Step,
  withDone,
} from '../lib/queue.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button, type ButtonProps } from './Button.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { CategoryBadge, PatientCode } from './pieces.tsx';
import { useRowAction } from './rowActions.ts';

interface Look {
  kind: ButtonProps['kind'];
  icon: IconName;
}

const LOOK: Partial<Record<RowAction, Look>> = {
  pedir: { kind: 'primary', icon: 'bed' },
  mover: { kind: 'admit', icon: 'enter' },
};

interface StepButtonProps {
  row: QueueRow;
  step: Step;
  /** Twelve buttons with the same weight would hide the one that goes first. */
  soft?: boolean;
}

export function StepButton({ row, step, soft }: StepButtonProps) {
  const { stale } = useTurn();
  const act = useRowAction();
  const { text, short, tipo } = step;
  const look = LOOK[tipo];
  return (
    <Button
      kind={soft && look?.kind === 'primary' ? 'soft' : look?.kind}
      off={stale || tipo === 'buscando' || tipo === 'esperar'}
      data-stop=""
      data-step={tipo}
      aria-label={`${text}, ${row.paciente_id}`}
      onClick={() => act(row, step)}
    >
      {look && <Icon name={look.icon} />}
      {short ? (
        <>
          <span className="long">{text}</span>
          <span className="short">{short}</span>
        </>
      ) : (
        text
      )}
    </Button>
  );
}

/** Where somebody was a moment ago: a second click lands here, not on whoever comes next. */
function GoneRow({ row, done }: { row: QueueRow; done: Done }) {
  const { undo, stale } = useTurn();
  return (
    <tr className="row gone" data-row={row.paciente_id}>
      <th scope="row" className="who-line">
        <PatientCode id={row.paciente_id} stop />
      </th>
      <td className="went">
        <Icon name="check" />
        {T.WENT(done.box)}
      </td>
      <td className="cta">
        {done.event && (
          <Button
            off={stale}
            data-stop=""
            aria-label={`${T.UNDO}, ${row.paciente_id}`}
            onClick={() => undo(done)}
          >
            {T.UNDO}
          </Button>
        )}
      </td>
    </tr>
  );
}

/** Who, how long, how late, and what to do. The rest is in the panel of the person. */
function Row({ row, context, next }: { row: QueueRow; context: RowContext; next: boolean }) {
  const marks = marksOf(row, context);
  // Having moved up has its own place, always there.
  const reason = marks.find(({ raised }) => !raised);
  const step = actionOf(row, context);
  return (
    <tr
      className="row"
      data-row={row.paciente_id}
      data-triage={row.categoria_triage}
      data-box={step.box ?? undefined}
    >
      <th scope="row" className="who-line">
        <PatientCode id={row.paciente_id} stop />
        <CategoryBadge category={row.categoria_triage} />
        {next && <b className="next">{T.ET3}</b>}
        {row.escalada && (
          <span className="raised" aria-hidden="true">
            <Icon name="arrowUp" />
            <span className="long">{T.ET4(row.categoria_efectiva)}</span>
            <span className="short">C{row.categoria_efectiva}</span>
          </span>
        )}
        {needsReason(row, step) && reason && (
          <span className="mark" aria-hidden="true">
            {reason.text}
          </span>
        )}
        {marks.length > 0 && (
          <span className="visually-hidden">{marks.map(({ text }) => text).join('. ')}</span>
        )}
      </th>
      <td className="wait">{durationLabel(row.espera_min)}</td>
      <td className="left">
        {row.excedido_min > 0 && <span className="over">+{durationLabel(row.excedido_min)}</span>}
      </td>
      <td className="cta">
        <StepButton row={row} step={step} soft={!next} />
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
    <tr className="group">
      <th scope="colgroup" colSpan={4}>
        <b>{T.ET1(category, rows.length)}</b>
        {raised > 0 && <span>{T.ET2(category + 1, raised)}</span>}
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
  const { board, done } = useTurn();
  const body = useRef<HTMLTableSectionElement>(null);
  const { onKeyDown, onFocusRow } = useRovingRows(body);
  return (
    <table className="queue">
      <caption className="visually-hidden">{T.TX1}</caption>
      <thead>
        <tr className="heads">
          <th scope="col">{T.UI7.person}</th>
          <th scope="col">{T.UI7.wait}</th>
          <th scope="col">{T.HEAD_LATE}</th>
          <th scope="col">
            <span className="visually-hidden">Acción</span>
          </th>
        </tr>
      </thead>
      <tbody ref={body} data-rows onKeyDown={onKeyDown} onFocus={onFocusRow}>
        {CATEGORIES.map((category) => {
          const inGroup = (row: QueueRow | null) => row?.categoria_efectiva === category;
          const entries = withDone(
            rows.filter(inGroup),
            done.filter(({ row }) => inGroup(row)),
          );
          if (entries.length === 0) return null;
          return (
            <Fragment key={category}>
              <GroupTitle category={category} rows={board.cola.filter(inGroup)} />
              {entries.map(({ row, done: gone }) =>
                gone ? (
                  <GoneRow key={row.paciente_id} row={row} done={gone} />
                ) : (
                  <Row
                    key={row.paciente_id}
                    row={row}
                    context={context}
                    next={row.paciente_id === board.cola[0]?.paciente_id}
                  />
                ),
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
