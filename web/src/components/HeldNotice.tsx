import { TX4, TX4_DO, TX4_SHORT } from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';

/** What the list is not showing because somebody acts on it. Its place is always reserved. */
export function HeldNotice() {
  const { held, showChanges } = useTurn();
  if (held === 0) return null;
  return (
    <>
      <span className="xl">{TX4(held)} </span>
      <Button kind="link" onClick={showChanges} aria-label={`${TX4(held)} ${TX4_DO}`}>
        <span className="xl">{TX4_DO}</span>
        <span className="sm">{TX4_SHORT(held)}</span>
      </Button>
    </>
  );
}
