import type { BoxView, CareRow } from '../../../src/contract.ts';
import { durationLabel } from '../lib/format.ts';
import * as T from '../lib/texts.ts';
import { useTurn } from '../turn.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { CategoryBadge, PatientCode } from './pieces.tsx';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How long somebody has been in, and past a point, the question nobody else will ask. */
export function Minutes({ care }: { care: CareRow }) {
  if (care.salida === 'en_plazo') {
    return <span className="muted">{durationLabel(care.minutos)}</span>;
  }
  return (
    <span className="long-in">
      {durationLabel(care.minutos)} <b>{T.LEFT_ASK}</b>
    </span>
  );
}

function Tile({ view, lit }: { view: BoxView; lit: boolean }) {
  const { board, done, ended, stale, go, leaveNow, undo } = useTurn();
  const { box, asignado_a, paso_por_registrar } = view;
  const inside = board.en_atencion.filter((care) => same(care.box, box));
  const [first] = inside;
  const [waits] = asignado_a;
  const left = done.find((gone) => gone.tipo === 'salida' && same(gone.box, box));
  let who = <span className="empty-box">{T.MINI.empty}</span>;
  let action = null;
  if (inside.length > 1 || paso_por_registrar) {
    who = <span>{paso_por_registrar ? T.MINI.who : T.MINI.several(inside.length)}</span>;
    action = (
      <Button aria-label={`${T.MINI.check} ${box}`} onClick={() => go('boxes')}>
        {T.MINI.check}
      </Button>
    );
  } else if (first) {
    who = (
      <>
        <PatientCode id={first.paciente_id} />
        <CategoryBadge category={first.categoria_triage} small />
        <Minutes care={first} />
      </>
    );
    action = !ended && (
      <Button
        kind="discharge"
        off={stale}
        aria-label={`${T.OUT.alta}, ${first.paciente_id}`}
        onClick={() => leaveNow(first, 'alta')}
      >
        <Icon name="exit" />
        {T.OUT.alta}
      </Button>
    );
  } else if (left) {
    who = <span>{T.WENT_OUT(left.paciente)}</span>;
    action = left.event && (
      <Button off={stale} aria-label={`${T.UNDO}, ${left.paciente}`} onClick={() => undo(left)}>
        {T.UNDO}
      </Button>
    );
  }
  const vacant = !first && !left && !paso_por_registrar;
  return (
    <li
      className={vacant ? 'tile vacant' : 'tile'}
      data-lit={lit || undefined}
      data-ask={(first && first.salida !== 'en_plazo') || undefined}
    >
      <b>{box}</b>
      <span className="in">
        {who}
        {waits && <span className="waits">{T.MINI.waits(waits)}</span>}
      </span>
      {action}
    </li>
  );
}

/** The eight boxes beside the queue: where there is room, without leaving the view. */
export function BoxTiles({ lit }: { lit: string | null }) {
  const { board } = useTurn();
  return (
    <ul className="tiles" aria-label="Boxes">
      {board.boxes.map((view) => (
        <Tile key={view.box} view={view} lit={lit !== null && same(lit, view.box)} />
      ))}
    </ul>
  );
}
