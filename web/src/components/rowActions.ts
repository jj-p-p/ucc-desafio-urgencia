import type { QueueRow } from '../../../src/contract.ts';
import { boxOf, type RowAction } from '../lib/queue.ts';
import { useTurn } from '../turn.ts';

/** The same action does the same from the row, the card, the box and the panel. */
export function useRowAction() {
  const { open, requestBox, callPerson } = useTurn();
  return (row: Pick<QueueRow, 'paciente_id' | 'asignacion'>, action: RowAction) => {
    const { paciente_id } = row;
    switch (action) {
      case 'pasar':
        return open({ tipo: 'pasar', paciente: paciente_id });
      case 'pedir':
      case 'reintentar':
        return requestBox(paciente_id);
      case 'llamar':
        return callPerson(paciente_id);
      case 'con_hora': {
        const box = boxOf(row);
        return open({
          tipo: 'hecho',
          draft: { paciente_id, hecho: 'atencion', ...(box && { box }) },
        });
      }
    }
  };
}
