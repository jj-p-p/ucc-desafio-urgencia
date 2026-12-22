import type {
  AlertView,
  LocalDateTime,
  RecentEvent,
  UnresolvedRow,
  UntriagedRow,
} from '../../../src/contract.ts';
import { laterChange } from '../lib/events.ts';
import { timeLabel } from '../lib/format.ts';
import { ALERT_LABEL, EVENT_LABEL, RESULT_LABEL } from '../lib/labels.ts';
import type { IconName } from './Icon.tsx';
import {
  CategoryBadge,
  EmptyState,
  PatientButton,
  Section,
  ShortList,
  StatusTag,
  type Tone,
} from './pieces.tsx';

interface ListProps<T> {
  rows: readonly T[];
  now: LocalDateTime;
  onOpen: (patientId: string) => void;
}

/** Solo aparece si hay alguien. */
export function UnresolvedList({ rows, now, onOpen }: ListProps<UnresolvedRow>) {
  if (rows.length === 0) return null;
  return (
    <Section id="por-aclarar" title="Por aclarar" count={rows.length}>
      <ShortList items={rows} limit={5} itemKey={(row) => row.paciente_id}>
        {(row) => (
          <div className="item" data-tone="warning">
            <div className="item-head">
              <PatientButton id={row.paciente_id} onOpen={onOpen} />
              {row.categoria && <CategoryBadge category={row.categoria} />}
              <span className="item-time">desde {timeLabel(row.desde, now)}</span>
            </div>
            <p>{row.mensaje}</p>
            <p className="secondary">Sin aceptar: {row.eventos.join(', ')}</p>
          </div>
        )}
      </ShortList>
    </Section>
  );
}

export function UntriagedList({ rows, now, onOpen }: ListProps<UntriagedRow>) {
  return (
    <Section id="esperando-triage" title="Esperando triage" count={rows.length}>
      {rows.length === 0 ? (
        <EmptyState>Nadie espera triage.</EmptyState>
      ) : (
        <ShortList items={rows} limit={5} itemKey={(row) => row.paciente_id}>
          {(row) => (
            <div className="item item-line">
              <PatientButton id={row.paciente_id} onOpen={onOpen} />
              <span className="item-wait">{row.espera_min} min</span>
              <span className="item-time">llegó {timeLabel(row.hora_llegada, now)}</span>
            </div>
          )}
        </ShortList>
      )}
    </Section>
  );
}

const LEVEL_TONE: Readonly<Record<AlertView['nivel'], Tone>> = {
  1: 'danger',
  2: 'warning',
  3: 'neutral',
};

function AlertItem({
  alert,
  now,
  onOpen,
}: { alert: AlertView } & Pick<ListProps<never>, 'now' | 'onOpen'>) {
  const { paciente_id } = alert;
  return (
    <div className="item" data-inactive={!alert.vigente}>
      <div className="item-head">
        <StatusTag tone={LEVEL_TONE[alert.nivel]} icon="alert">
          {ALERT_LABEL[alert.tipo]}
        </StatusTag>
        {paciente_id && <PatientButton id={paciente_id} onOpen={onOpen} />}
        <span className="item-time">{timeLabel(alert.hora, now)}</span>
      </div>
      <p>{alert.mensaje}</p>
    </div>
  );
}

export function AlertList({ rows, now, onOpen }: ListProps<AlertView>) {
  const current = rows.filter((alert) => alert.vigente);
  const past = rows.filter((alert) => !alert.vigente);
  const item = (alert: AlertView) => <AlertItem alert={alert} now={now} onOpen={onOpen} />;
  return (
    <Section id="alertas" title="Alertas vigentes" count={current.length}>
      {current.length === 0 ? (
        <EmptyState>No hay alertas vigentes.</EmptyState>
      ) : (
        <ShortList items={current} limit={4} itemKey={(alert) => alert.alerta_id}>
          {item}
        </ShortList>
      )}
      {past.length > 0 && (
        <details>
          <summary>Sin vigencia ({past.length})</summary>
          <ShortList items={past} limit={10} itemKey={(alert) => alert.alerta_id}>
            {item}
          </ShortList>
        </details>
      )}
    </Section>
  );
}

const RESULT_STYLE: Readonly<Record<RecentEvent['resultado'], [Tone, IconName]>> = {
  aceptado: ['success', 'check'],
  duplicado: ['neutral', 'check'],
  rechazado: ['danger', 'close'],
};

export function EventLog({ rows, now, onOpen }: ListProps<RecentEvent>) {
  // El mismo evento puede llegar varias veces: se numeran del más antiguo al más nuevo.
  const numbered = rows.map((row, index) => ({
    row,
    key: `${row.event_id}-${rows.length - index}`,
  }));
  if (rows.length === 0) return <EmptyState>Todavía no llegan eventos.</EmptyState>;
  return (
    <ShortList items={numbered} limit={8} itemKey={({ key }) => key}>
      {({ row }) => {
        const [tone, icon] = RESULT_STYLE[row.resultado];
        const change = laterChange(row);
        return (
          <div className="item">
            <div className="item-head">
              <PatientButton id={row.evento.paciente_id} onOpen={onOpen} />
              <span>{EVENT_LABEL[row.evento.tipo]}</span>
              <span className="item-time">{timeLabel(row.evento.fecha_hora, now)}</span>
            </div>
            <div className="item-head">
              <StatusTag tone={tone} icon={icon}>
                {RESULT_LABEL[row.resultado]}
              </StatusTag>
              <span className="secondary">
                {row.event_id}
                {row.atrasado && ', atrasado'}
              </span>
            </div>
            {row.motivo && <p>{row.motivo}</p>}
            {row.conflicto && <p>Ya existía con otro contenido; se conserva el primero.</p>}
            {change && <p className="change">{change}</p>}
          </div>
        );
      }}
    </ShortList>
  );
}
