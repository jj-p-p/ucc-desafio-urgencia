import { type ComponentProps, type ReactNode, useId } from 'react';
import type { CategoryNumber } from '../../../src/contract.ts';
import { TITLES } from '../lib/labels.ts';
import { CategoryBadge } from './pieces.tsx';

/** What the service accepts as a code or a box. */
export const ID_PATTERN = '[A-Za-z0-9._\\-]{1,64}';
export const CATEGORIES: readonly CategoryNumber[] = [1, 2, 3, 4, 5];

interface FieldProps {
  label: string;
  className?: string;
  children: (id: string) => ReactNode;
}

export function Field({ label, className, children }: FieldProps) {
  const id = useId();
  return (
    <div className={className ? `fld ${className}` : 'fld'}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

export function TextField({
  label,
  className,
  ...input
}: { label: string } & ComponentProps<'input'>) {
  return (
    <Field label={label} {...(className && { className })}>
      {(id) => <input {...input} id={id} className="field" />}
    </Field>
  );
}

interface PatientFieldProps {
  label: string;
  /** The whole code. */
  value: string;
  onChange: (code: string) => void;
  /** Free code, for those that are not PAC- and a number. */
  free: boolean;
  first?: boolean;
  off?: boolean;
  hideLabel?: boolean;
}

const PREFIX = 'PAC-';

/**
 * The prefix is fixed and only the number is typed: a code written by hand in a hurry is the most
 * common way to lose somebody. «pac-300» pasted whole is understood too.
 */
export function PatientField(props: PatientFieldProps) {
  const { label, value, onChange, free, first, off, hideLabel } = props;
  const id = useId();
  const shown =
    !free && value.toUpperCase().startsWith(PREFIX) ? value.slice(PREFIX.length) : value;
  return (
    <div className="fld">
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <span className="field" data-off={off || undefined}>
        {!free && <b aria-hidden="true">{PREFIX}</b>}
        <input
          id={id}
          required
          autoComplete="off"
          pattern={ID_PATTERN}
          inputMode={free ? 'text' : 'numeric'}
          title={free ? TITLES.code : TITLES.number}
          readOnly={off}
          value={shown}
          {...(first && { 'data-first': '' })}
          onChange={(event) => {
            const typed = event.target.value.trim();
            const bare = typed.replace(/^pac-/i, '');
            onChange(free || bare === '' ? typed : PREFIX + bare);
          }}
        />
      </span>
    </div>
  );
}

interface OptionsProps<Value extends string | number> {
  /** Read by a screen reader before each option. */
  legend: string;
  className: string;
  value: Value | null;
  onChange: (value: Value) => void;
  options: readonly {
    value: Value;
    content: ReactNode;
    off?: boolean;
    name?: string;
  }[];
  optionClass?: string;
}

/** Native radio buttons, so arrows, space and the screen reader work by themselves. */
export function Options<Value extends string | number>(props: OptionsProps<Value>) {
  const { legend, className, value, onChange, options, optionClass } = props;
  const group = useId();
  return (
    <fieldset className={className}>
      <legend className="visually-hidden">{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className={optionClass} data-off={option.off || undefined}>
          <input
            type="radio"
            className="visually-hidden"
            name={group}
            disabled={option.off}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            aria-label={option.name}
          />
          {option.content}
        </label>
      ))}
    </fieldset>
  );
}

interface LevelsProps {
  legend: string;
  value: CategoryNumber | null;
  onChange: (category: CategoryNumber) => void;
  /** The one it already has: choosing it would change nothing. */
  current?: CategoryNumber;
  /** Only the more urgent ones. */
  below?: CategoryNumber;
}

export function Levels({ legend, value, onChange, current, below }: LevelsProps) {
  return (
    <Options
      legend={legend}
      className="levels"
      value={value}
      onChange={onChange}
      options={CATEGORIES.map((category) => ({
        value: category,
        off: category === current || (below !== undefined && category >= below),
        content: <CategoryBadge category={category} />,
      }))}
    />
  );
}
