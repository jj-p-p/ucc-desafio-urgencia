import { type RefObject, useLayoutEffect, useState } from 'react';
import { useNow } from '../hooks.ts';
import { type StripInput, urgentPieces } from '../lib/strip.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Icon } from './Icon.tsx';
import { Weighed } from './pieces.tsx';

/** The model of the strip follows the last board, never the one the list holds. */
export function useStripInput(): StripInput {
  const { board, pending, notices, health, heard, seen, volvio, dismissed } = useTurn();
  const now = useNow();
  return {
    board,
    pending,
    notices,
    health,
    heardAt: heard.at,
    now,
    seen,
    volvio,
    dismissed,
  };
}

/**
 * The first wording that fits. Measured, not counted: the same strip has 746 px at 1280 and 894 at
 * 1440, and the letters of the person's browser may be bigger.
 */
export function useFit(cell: RefObject<HTMLElement | null>, texts: readonly string[]) {
  const [width, setWidth] = useState(0);
  const [fit, setFit] = useState({ key: '', level: 0 });
  const key = `${width}|${texts.join('|')}`;
  const last = texts.length - 1;
  const level = Math.min(fit.key === key ? fit.level : 0, last);

  useLayoutEffect(() => {
    const element = cell.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    // The real letters may be wider than the ones shown while they load.
    void document.fonts?.ready.then(() => setWidth((current) => current - 0.001));
    return () => observer.disconnect();
  }, [cell]);

  useLayoutEffect(() => {
    const element = cell.current;
    if (!element || level >= last) return;
    const over =
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1;
    if (over) setFit({ key, level: level + 1 });
  }, [cell, key, level, last]);

  return level;
}

/** In the header, in a place that is always there: the lists below never move because of it. */
export function Urgent() {
  const [first, ...others] = urgentPieces(useStripInput());
  const { open, go } = useTurn();
  if (!first) return null;
  const { patient, tone, icon, text } = first;
  const content = (
    <>
      {icon && <Icon name={icon} />}
      <span>
        <Weighed text={text} />
      </span>
    </>
  );
  return (
    <div className="urgent" data-tone={tone} role="status">
      {patient ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => open({ tipo: 'persona', paciente: patient })}
        >
          {content}
        </button>
      ) : (
        <span className="fact">{content}</span>
      )}
      {others.length > 0 && (
        <button
          type="button"
          aria-label={T.FR11_NAME(others.length)}
          onClick={() => go('historial', 'avisos')}
        >
          +{others.length}
        </button>
      )}
    </div>
  );
}
