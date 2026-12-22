import type { DialogRequest } from '../turn.ts';
import { AnotherPersonDialog } from './AnotherPersonDialog.tsx';
import { CallDialog, CodeDialog } from './CallDialogs.tsx';
import { CorrectDialog } from './CorrectDialog.tsx';
import { AnnulDialog, DischargeDialog } from './DischargeDialogs.tsx';
import { FactDialog } from './FactDialog.tsx';
import { MoveDialog } from './MoveDialog.tsx';
import { PersonDialog } from './PersonDialog.tsx';
import { CategoryDialog, TriageDialog } from './TriageDialogs.tsx';
import { MoreDialog, NewTurnDialog, TurnDialog } from './TurnDialogs.tsx';

interface DialogsProps {
  request: DialogRequest;
  /** To the start screen, with this turn still open. */
  onLeave: () => void;
}

export function AnyDialog({ request, onLeave }: DialogsProps) {
  switch (request.tipo) {
    case 'persona':
      return <PersonDialog patient={request.paciente} />;
    case 'pasar':
      return <MoveDialog patient={request.paciente} />;
    case 'triage':
      return <TriageDialog patient={request.paciente} />;
    case 'categoria':
      return <CategoryDialog patient={request.paciente} />;
    case 'corregir':
      return <CorrectDialog patient={request.paciente} />;
    case 'salida':
      return <DischargeDialog patient={request.paciente} />;
    case 'salida_anterior':
      return <DischargeDialog patient={request.paciente} at={request.hora} />;
    case 'anular_salida':
      return <AnnulDialog patient={request.paciente} event={request.evento} box={request.box} />;
    case 'anular_llegada':
      return <AnnulDialog patient={request.paciente} event={request.evento} />;
    case 'otra_persona':
      return <AnotherPersonDialog patient={request.paciente} />;
    case 'hecho':
      return <FactDialog draft={request.draft} />;
    case 'codigo':
      return <CodeDialog patient={request.paciente} />;
    case 'llamado':
      return (
        <CallDialog patient={request.paciente} visit={request.visita} call={request.llamado} />
      );
    case 'turno':
      return <TurnDialog />;
    case 'nuevo_turno':
      return <NewTurnDialog onLeave={onLeave} />;
    case 'mas':
      return <MoreDialog />;
  }
}
