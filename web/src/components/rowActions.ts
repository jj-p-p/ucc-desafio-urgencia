import type { QueueRow } from '../../../src/contract.ts';
import { boxOf, type Step } from '../lib/queue.ts';
import { useTurn } from '../turn.ts';

/** The same action does the same from the row, the card, the box and the panel. */
export function useRowAction() {
  const { open, requestBox, callPerson, moveNow } = useTurn();
  return (row: QueueRow, { tipo, box }: Pick<Step, 'tipo' | 'box'>) => {
    const { paciente_id } = row;
    switch (tipo) {
      case 'mover':
        return box === null ? undefined : moveNow(row, box);
      case 'pasar':
        return open({ tipo: 'pasar', paciente: paciente_id });
      case 'pedir':
      case 'reintentar':
        return requestBox(paciente_id);
      case 'llamar':
        return callPerson(paciente_id);
      case 'buscando':
        return undefined;
      case 'con_hora': {
        const known = boxOf(row);
        return open({
          tipo: 'hecho',
          draft: { paciente_id, hecho: 'atencion', ...(known && { box: known }) },
        });
      }
    }
  };
}
