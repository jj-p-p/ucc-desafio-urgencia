import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { useNow } from '../hooks.ts';
import { bedsModel, type StripInput, type StripPiece, stripModel } from '../lib/strip.ts';
import * as T from '../lib/texts.ts';
import { placeLink } from '../lib/view.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { ViewLink } from './Header.tsx';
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

function Piece({ piece }: { piece: StripPiece }) {
  const { open, dismiss, stale } = useTurn();
  const { patient, settle, tone, icon, text } = piece;
  const content = (
    <>
      {icon && <Icon name={icon} />}
      <span>
        <Weighed text={text} />
      </span>
    </>
  );
  if (patient) {
    return (
      <button
        type="button"
        className="piece"
        data-tone={tone}
        aria-haspopup="dialog"
        onClick={() => open({ tipo: 'persona', paciente: patient })}
      >
        {content}
      </button>
    );
  }
  if (!settle) {
    return (
      <span className="piece" data-tone={tone}>
        {content}
      </span>
    );
  }
  return (
    <span className="piece jump" data-tone={tone}>
      {content}
      <Button
        kind="link"
        off={stale}
        onClick={() => {
          dismiss(settle);
          open({ tipo: 'hecho', draft: {} });
        }}
      >
        {T.BD.pastFact}
      </Button>
      <button
        type="button"
        className="fix"
        aria-label="Descartar aviso"
        onClick={() => dismiss(settle)}
      >
        <Icon name="close" />
      </button>
    </span>
  );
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

export function BedsCell() {
  const input = useStripInput();
  const { dismiss } = useTurn();
  const { tone, icon, lines, short, settle } = bedsModel(input);
  return (
    <div className="beds" data-tone={tone}>
      {icon && <Icon name="bed" />}
      <span className="long lines">
        {lines.map((line) => (
          <span key={line.strong + line.rest}>
            <Weighed text={line} />
          </span>
        ))}
      </span>
      <span className="short">
        <Weighed text={short} />
      </span>
      {settle && (
        <button
          type="button"
          className="fix"
          aria-label="Descartar aviso de camas"
          onClick={() => dismiss(settle)}
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

/** Two fixed cells and a button. Neither its height nor its columns depend on what it says. */
export function Strip() {
  const input = useStripInput();
  const { ended, board, extendHere, stale } = useTurn();
  const model = stripModel(input);
  const cell = useRef<HTMLDivElement>(null);
  const texts = model.steps.map(({ pieces }) =>
    pieces.map(({ text }) => text.strong + text.rest).join(' '),
  );
  const step = model.steps[useFit(cell, texts)];

  const more = (count: number, className: string) => (
    <ViewLink
      className={`link ${className}`}
      to={placeLink('historial', 'avisos')}
      view="historial"
      section="avisos"
      aria-label={T.FR11_NAME(count)}
      data-tone={model.hiddenTone && count > 0 ? 'warning' : undefined}
    >
      {T.FR11(count)}
    </ViewLink>
  );
  return (
    <section className="strip" aria-label="Avisos del turno">
      <div className="people" ref={cell}>
        {step?.pieces.map((piece) => (
          <Piece key={piece.key} piece={piece} />
        ))}
      </div>
      <div className="phone-people">
        {model.phone.lines.map((line) => (
          <span key={line.map((piece) => piece.key).join()} className="phone-line">
            {line.map((piece) => (
              <Piece key={piece.key} piece={piece} />
            ))}
          </span>
        ))}
      </div>
      <BedsCell />
      <div className="notices">
        {ended ? (
          <Button
            off={stale}
            aria-label={T.EXTEND_NAME(board.reloj.fin)}
            onClick={() => void extendHere()}
          >
            {T.BD.extend}
          </Button>
        ) : (
          <>
            {more(step?.hidden ?? 0, 'long')}
            {more(model.phone.hidden, 'short')}
          </>
        )}
      </div>
    </section>
  );
}
