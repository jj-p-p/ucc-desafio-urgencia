import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';

interface DialogProps {
  title: ReactNode;
  /** Next to the title. */
  aside?: ReactNode;
  /** `wide`: moving to a box. `sheet`: fixed title and actions, the rest scrolls. */
  size?: 'wide' | 'sheet' | 'full';
  className?: string;
  /** Escape, or a press outside. */
  onClose: () => void;
  /** The element with `data-first` has the focus when it opens; if none, the first control. */
  children: ReactNode;
}

/** The native modal gives what the keyboard needs: focus inside, Escape and going back. */
export function Dialog({ title, aside, size, className, onClose, children }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Selecting text and releasing outside also ends in a click on the backdrop. */
  const pressedOutside = useRef(false);
  const id = useId();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>('[data-first]')?.focus();
    return () => element.close();
  }, []);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: with the keyboard it closes with Escape
    <dialog
      ref={dialog}
      className={['dialog', size, className].filter(Boolean).join(' ')}
      aria-labelledby={id}
      onCancel={(event) => {
        if (event.target !== dialog.current) return;
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        pressedOutside.current = event.target === dialog.current;
      }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === dialog.current) onClose();
      }}
    >
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 id={id} tabIndex={-1} data-title>
            {title}
          </h2>
          {aside}
        </div>
        {children}
      </div>
    </dialog>
  );
}
