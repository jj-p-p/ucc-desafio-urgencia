import { Fragment } from 'react';
import type { AlertView } from '../../../src/contract.ts';
import { bandGroups } from '../lib/alerts.ts';
import { ALERT_LABEL } from '../lib/labels.ts';
import { Icon } from './Icon.tsx';
import { PatientButton } from './pieces.tsx';

interface AlertBandProps {
  alerts: readonly AlertView[];
  onOpen: (patientId: string) => void;
}

export function AlertBand({ alerts, onOpen }: AlertBandProps) {
  const groups = bandGroups(alerts);
  if (groups.length === 0) return null;
  // Con varios avisos, la banda dice solo qué y quiénes: así no empuja hacia abajo a quien sigue.
  // El motivo de cada uno está en la lista de alertas.
  const single = groups.length === 1 && groups[0]?.alertas.length === 1;
  return (
    <section className="band" aria-label="Actuar ya">
      <ul>
        {groups.map((group) => (
          <li key={group.tipo}>
            <strong className="band-title">
              <Icon name="alert" />
              {ALERT_LABEL[group.tipo]}
              {group.alertas.length > 1 && ` (${group.alertas.length})`}
            </strong>
            {group.alertas.map(({ alerta_id, paciente_id, mensaje }) => (
              <Fragment key={alerta_id}>
                {paciente_id && <PatientButton id={paciente_id} onOpen={onOpen} />}
                {single && <span className="band-message">{mensaje}</span>}
              </Fragment>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
