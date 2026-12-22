import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Sentence } from './pieces.tsx';

/** What the last action did, until the next one. */
export function ReceiptLine() {
  const { receipt, open, stale } = useTurn();
  if (!receipt) return null;
  const { text, short, action, quiet } = receipt;
  if (quiet) return <span className="visually-hidden">{text}</span>;
  return (
    <span className="done">
      <span className={short ? 'long' : undefined}>
        <Sentence>{text}</Sentence>
      </span>
      {short && (
        <span className="short">
          <Sentence>{short}</Sentence>
        </span>
      )}
      {action && (
        <Button
          kind="link"
          off={stale}
          onClick={() => ('run' in action ? action.run() : open(action.dialog))}
        >
          {action.text}
        </Button>
      )}
    </span>
  );
}
