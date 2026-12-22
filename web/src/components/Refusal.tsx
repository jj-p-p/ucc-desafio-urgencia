import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Sentence } from './pieces.tsx';

/** Why the last order was not accepted, where its receipt would have been. */
export function Refusal() {
  const { refusal, refuse } = useTurn();
  if (!refusal) return null;
  return (
    <div className="refusal" role="alert">
      <p>
        <Sentence>{refusal}</Sentence>
      </p>
      <Button kind="link" onClick={() => refuse(null)}>
        {T.BD.close}
      </Button>
    </div>
  );
}
