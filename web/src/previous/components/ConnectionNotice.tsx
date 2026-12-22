import { useEffect, useState } from 'react';
import { ageLabel } from '../../lib/format.ts';
import { Icon } from './Icon.tsx';

const REFRESH_MS = 10_000;

interface ConnectionNoticeProps {
  since: number;
  onRetry: () => void;
}

/**
 * Va al final de la página y se mantiene pegado abajo: se ve en cualquier punto del recorrido, y al
 * aparecer o irse no corre la cola bajo el puntero.
 */
export function ConnectionNotice({ since, onRetry }: ConnectionNoticeProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="notice connection-notice" data-tone="warning" aria-label="Conexión">
      <Icon name="offline" />
      <p>
        <strong>Datos de hace {ageLabel(Math.max(0, now - since))}.</strong> Reconectando.
      </p>
      <button type="button" className="button" onClick={onRetry}>
        Reintentar
      </button>
    </section>
  );
}
