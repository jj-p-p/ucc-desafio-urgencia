import type { CareRow, CategoryNumber, OrderResponse, QueueRow } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Notice, Sentence } from '../components/pieces.tsx';
import * as T from '../lib/texts-views.ts';
import { useTurn } from '../turn.ts';

/** Why it did not work. The dialog stays open with what was chosen. */
export function Failure({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Notice tone="danger" urgent>
      <Sentence>{message}</Sentence>
    </Notice>
  );
}

export function Cancel({ first }: { first?: boolean }) {
  const { close } = useTurn();
  return (
    <Button onClick={() => close()} {...(first && { 'data-first': '' })}>
      {T.BD.cancel}
    </Button>
  );
}

export function Close() {
  const { close } = useTurn();
  return (
    <Button data-first="" onClick={() => close()}>
      {T.BD.close}
    </Button>
  );
}

/** Where somebody is now, in the last board. */
export function usePerson(patient: string) {
  const { board } = useTurn();
  const same = <Row extends { paciente_id: string }>(rows: readonly Row[]): Row | undefined =>
    rows.find(({ paciente_id }) => paciente_id.toLowerCase() === patient.toLowerCase());
  return {
    row: same<QueueRow>(board.cola),
    untriaged: same(board.esperando_triage),
    unclear: same(board.por_aclarar),
    care: same<CareRow>(board.en_atencion),
  };
}

export const goalOf = (
  groups: readonly { categoria: CategoryNumber; objetivo_min: number }[],
  category: CategoryNumber,
) => groups.find(({ categoria }) => categoria === category)?.objetivo_min ?? 0;

/** The hour is that of the visit the order answers about. */
export const hourOf = (value: string | null | undefined) => (value ?? '').slice(11, 16);

export const placeIn = (
  board: { cola: readonly QueueRow[] } | null,
  patient: string,
): number | null =>
  board?.cola.find(({ paciente_id }) => paciente_id === patient)?.posicion ?? null;

export const visitOf = (answer: OrderResponse) => answer.episodio;
