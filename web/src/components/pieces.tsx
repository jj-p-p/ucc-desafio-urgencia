import type { ReactNode } from 'react';
import type { CategoryNumber } from '../../../src/contract.ts';
import { durationLabel, shortDurationLabel } from '../lib/format.ts';
import { type Emphasis, UI4 } from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** Always the triage category, the one that sets the goal. The group title says the current one. */
export function CategoryBadge({ category, small }: { category: CategoryNumber; small?: boolean }) {
  return (
    <span className={small ? 'badge small' : 'badge'} data-category={category}>
      <span className="visually-hidden">Triage </span>C{category}
    </span>
  );
}

/** «8 h 47 min», and «8 h 47» where the row is narrow. */
export function Duration({ minutes }: { minutes: number }) {
  const long = durationLabel(minutes);
  const short = shortDurationLabel(minutes);
  if (long === short) return long;
  return (
    <>
      <span className="long">{long}</span>
      <span className="short">{short}</span>
    </>
  );
}

export function Weighed({ text }: { text: Emphasis }) {
  return (
    <>
      {text.strong && <b>{text.strong}</b>}
      {text.rest}
    </>
  );
}

const CODES = /((?:PAC|BOX)-\d+|\bC\d a C\d\b|\bC\d\b)/g;

/** Codes never break in two lines. */
export function Sentence({ children }: { children: string }) {
  return children.split(CODES).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

interface PatientCodeProps {
  id: string;
  /** One of the stops of its row: the list is a single stop of the Tab key. */
  stop?: boolean;
}

/** Opens the panel of the person. */
export function PatientCode({ id, stop }: PatientCodeProps) {
  const { open } = useTurn();
  return (
    <button
      type="button"
      className="patient"
      aria-haspopup="dialog"
      data-code={id}
      {...(stop && { 'data-stop': '' })}
      onClick={() => open({ tipo: 'persona', paciente: id })}
    >
      {id}
    </button>
  );
}

interface NoticeProps {
  tone?: 'warning' | 'danger' | 'success';
  /** Interrupts the screen reader: only for the answer to what the person just did. */
  urgent?: boolean;
  children: ReactNode;
}

export function Notice({ tone = 'warning', urgent, children }: NoticeProps) {
  return (
    <div className="notice" data-tone={tone} role={urgent ? 'alert' : undefined}>
      <Icon name={tone === 'success' ? 'check' : 'alert'} />
      <div>{children}</div>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div className="notice" data-tone="danger" role="alert">
      <Icon name="alert" />
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>{UI4.retry}</Button>}
    </div>
  );
}
