import { type ReactNode, useState } from 'react';
import type { AssignmentView, CategoryNumber, QueueRow } from '../../../../src/contract.ts';
import { clockTime, escalationParts } from '../../lib/format.ts';
import { Icon, type IconName } from './Icon.tsx';

export function CategoryBadge({ category }: { category: CategoryNumber }) {
  return (
    <span className="badge" data-category={category}>
      C{category}
    </span>
  );
}

export function WaitTime({ row }: { row: QueueRow }) {
  return (
    <span className="wait">
      <strong>{row.espera_min} min</strong>{' '}
      <span className="secondary">objetivo {row.objetivo_min}</span>
    </span>
  );
}

export type Tone = 'danger' | 'warning' | 'success' | 'info' | 'brand' | 'neutral';

interface StatusTagProps {
  tone: Tone;
  icon: IconName;
  children: ReactNode;
}

export function StatusTag({ tone, icon, children }: StatusTagProps) {
  return (
    <span className="tag" data-tone={tone}>
      <Icon name={icon} />
      <span>{children}</span>
    </span>
  );
}

/** Exceso y escalamiento de una persona, cada uno con su dato o su motivo. */
export function WaitStatus({ row }: { row: QueueRow }) {
  const escalation = escalationParts(row.motivo);
  return (
    <>
      {row.excedido_min > 0 && (
        <StatusTag tone="danger" icon="clock">
          Excedido por {row.excedido_min} min
        </StatusTag>
      )}
      {row.escalada && (
        <span className="escalation">
          <StatusTag tone="brand" icon="arrowUp">
            {escalation.label}
          </StatusTag>{' '}
          {escalation.detail && <span className="secondary">{escalation.detail}</span>}
        </span>
      )}
    </>
  );
}

interface BoxStatusText {
  tone: Tone;
  icon: IconName;
  label: string;
  detail: string | null;
}

/** Null cuando no hay ninguna solicitud abierta: se puede pedir box. */
export function boxStatus(assignment: AssignmentView | null): BoxStatusText | null {
  if (!assignment) return null;
  const attempt =
    assignment.intento_actual === null ? null : `intento ${assignment.intento_actual} de 3`;
  switch (assignment.estado) {
    case 'cerrada':
      return null;
    case 'asignado':
      return { tone: 'success', icon: 'bed', label: `${assignment.box} asignado`, detail: null };
    case 'solicitando':
    case 'pendiente_de_box':
      // Un reintento de fondo no la saca de pendiente: nadie sabe todavía si hay box.
      if (assignment.pendiente_desde === null) {
        return { tone: 'info', icon: 'bed', label: 'Pidiendo box', detail: attempt };
      }
      return {
        tone: 'warning',
        icon: 'hourglass',
        label: 'Pendiente de box',
        detail: attempt ?? `desde las ${clockTime(assignment.pendiente_desde)}`,
      };
    case 'requiere_revision':
      return {
        tone: 'danger',
        icon: 'alert',
        label: 'Requiere revisión',
        detail: 'solicitud sin resolver',
      };
    case 'reemplazada':
      return {
        tone: 'neutral',
        icon: 'bed',
        label: 'Atención sin box confirmado',
        detail: 'falta saber si quedó uno reservado',
      };
    case 'box_sin_uso':
      return {
        tone: 'warning',
        icon: 'bed',
        label: `${assignment.box} sin uso`,
        detail: 'quedó reservado',
      };
  }
}

export function BoxStatus({ assignment }: { assignment: AssignmentView | null }) {
  const status = boxStatus(assignment);
  if (!status) return null;
  return (
    <span className="box-status">
      <StatusTag tone={status.tone} icon={status.icon}>
        {status.label}
      </StatusTag>
      {status.detail && <span className="secondary">{status.detail}</span>}
    </span>
  );
}

/** Abre el panel de una persona. Falta en la pantalla de sala, donde solo se mira. */
export type OpenPatient = ((patientId: string) => void) | undefined;

interface PatientCodeProps {
  id: string;
  onOpen: OpenPatient;
}

export function PatientCode({ id, onOpen }: PatientCodeProps) {
  if (!onOpen) return <span className="patient">{id}</span>;
  return (
    <button type="button" className="patient" aria-haspopup="dialog" onClick={() => onOpen(id)}>
      {id}
    </button>
  );
}

interface SectionProps {
  id: string;
  title: string;
  count?: number;
  children: ReactNode;
}

/** Recibe el foco cuando se llega por un enlace interno. */
export function Section({ id, title, count, children }: SectionProps) {
  return (
    <section className="section" aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>
        {title}
        {count !== undefined && <span className="count">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

interface ShortListProps<T> {
  items: readonly T[];
  limit: number;
  itemKey: (item: T) => string;
  children: (item: T) => ReactNode;
}

/** Lista que muestra lo primero y deja el resto a un clic, para no alargar la página. */
export function ShortList<T>({ items, limit, itemKey, children }: ShortListProps<T>) {
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, limit);
  return (
    <>
      <ul className="list">
        {shown.map((item) => (
          <li key={itemKey(item)}>{children(item)}</li>
        ))}
      </ul>
      {items.length > limit && (
        <button
          type="button"
          className="button button-quiet"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Ver menos' : `Ver los ${items.length}`}
        </button>
      )}
    </>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div className="notice" data-tone="danger" role="alert">
      <Icon name="alert" />
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          Reintentar
        </button>
      )}
    </div>
  );
}
