import type { ComponentProps, MouseEvent } from 'react';

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'disabled'> {
  /** `primary` is the only filled one, at most once per view. `plain` has no border. */
  kind?: 'primary' | 'plain' | 'link' | undefined;
  /** Not available: keeps its place and the focus, and does nothing. */
  off?: boolean | undefined;
  submit?: boolean;
}

const CLASS = { primary: 'button button-primary', plain: 'button plain', link: 'link' };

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
