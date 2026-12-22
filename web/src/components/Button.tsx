import type { ComponentProps, MouseEvent } from 'react';

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'disabled'> {
  /**
   * The colour says what it does: `primary` asks for something, `admit` sends somebody into a box
   * and `discharge` out of it. `soft` is `primary` for whoever is not next. Everything else has no
   * colour.
   */
  kind?: 'primary' | 'soft' | 'admit' | 'discharge' | 'link' | undefined;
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
      className={className ? `${base} ${className}` : base}
      aria-disabled={off || undefined}
      onClick={press}
    />
  );
}
