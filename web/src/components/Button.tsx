import type { ComponentProps, MouseEvent } from 'react';

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'disabled'> {
  /**
   * The colour says what it does: `primary` asks for something, `admit` sends somebody into a box
   * and `discharge` out of it. `soft` is `primary` for whoever is not next. Everything else has no
   * colour. `icon` needs an `aria-label`; `choice` is one answer of a question; `bare` only behaves
   * as a button, and its place gives it a look.
   */
  kind?:
    | 'primary'
    | 'soft'
    | 'admit'
    | 'discharge'
    | 'link'
    | 'icon'
    | 'choice'
    | 'bare'
    | undefined;
  /** Not available: keeps its place and the focus, and does nothing. */
  off?: boolean | undefined;
  submit?: boolean;
}

const CLASS = {
  primary: 'button button-primary',
  soft: 'button button-soft',
  admit: 'button button-primary button-admit',
  discharge: 'button button-primary button-discharge',
  link: 'link',
  icon: 'fix',
  choice: 'choice',
  bare: undefined,
};

export function Button({ kind, off, submit, className, onClick, ...rest }: ButtonProps) {
  function press(event: MouseEvent<HTMLButtonElement>) {
    if (off) event.preventDefault();
    else onClick?.(event);
  }
  const base = kind ? CLASS[kind] : 'button';
  return (
    <button
      {...rest}
      type={submit ? 'submit' : 'button'}
      className={[base, className].filter(Boolean).join(' ') || undefined}
      aria-disabled={off || undefined}
      onClick={press}
    />
  );
}
