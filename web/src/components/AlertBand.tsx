import { Fragment } from 'react';
import type { AlertView, QueueRow } from '../../../src/contract.ts';
import { bandGroups } from '../lib/alerts.ts';
import { ALERT_LABEL } from '../lib/labels.ts';
import { Icon } from './Icon.tsx';
import { PatientButton } from './pieces.tsx';

/** En una caída larga hay decenas de pendientes: todos juntos empujarían a quien sigue. */
const SHOWN = 4;

interface AlertBandProps {
  alerts: readonly AlertView[];
  queue: readonly QueueRow[];
  /** La página incluye la lista de alertas, donde están todos. */
  hasList: boolean;
  onOpen: (patientId: string) => void;
}

function MoreAlerts({ count, linked }: { count: number; linked: boolean }) {
  const label = `y ${count} más`;
  return linked ? (
    <a className="band-more" href="#alertas">
      {label}
    </a>
  ) : (
    <span>{label}</span>
  );
}

export function AlertBand({ alerts, queue, hasList, onOpen }: AlertBandProps) {
  const groups = bandGroups(alerts, queue);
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
            {group.alertas.slice(0, SHOWN).map(({ alerta_id, paciente_id, mensaje }) => (
              <Fragment key={alerta_id}>
                {paciente_id && <PatientButton id={paciente_id} onOpen={onOpen} />}
                {single && <span className="band-message">{mensaje}</span>}
              </Fragment>
            ))}
            {group.alertas.length > SHOWN && (
              <MoreAlerts count={group.alertas.length - SHOWN} linked={hasList} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
