import type { BoardSummary } from '../../../src/contract.ts';
import { countLabel } from '../lib/format.ts';
import { Icon } from './Icon.tsx';
import { CategoryBadge } from './pieces.tsx';

export function SummaryStrip({ summary }: { summary: BoardSummary }) {
  const { esperando_c3, umbral, sobre_umbral } = summary.saturacion;
  return (
    <section className="summary" aria-label="Resumen">
      <dl>
        <div className="figure">
          <dt>En la cola</dt>
          <dd>{summary.esperando}</dd>
        </div>
        <div className="figure" data-tone={summary.excedidos > 0 ? 'danger' : undefined}>
          <dt>Excedidos</dt>
          <dd>{summary.excedidos}</dd>
        </div>
        <div className="figure" data-tone={summary.pendientes_de_box > 0 ? 'warning' : undefined}>
          <dt>Pendientes de box</dt>
          <dd>{summary.pendientes_de_box}</dd>
        </div>
        <div className="figure">
          <dt>En atención</dt>
          <dd>{summary.en_atencion}</dd>
        </div>
      </dl>
      <ul className="summary-categories" aria-label="Esperando por categoría">
        {summary.por_categoria.map(({ categoria, esperando, excedidos }) => (
          <li key={categoria}>
            <CategoryBadge category={categoria} />
            <strong>{esperando}</strong>
            {excedidos > 0 && (
              <span className="secondary">{countLabel(excedidos, 'excedido', 'excedidos')}</span>
            )}
          </li>
        ))}
      </ul>
      {sobre_umbral && (
        <p className="saturation">
          <Icon name="people" />
          <span>
            <strong className="saturation-title">Saturación.</strong> {esperando_c3} personas en C3
            esperando. El umbral es {umbral}.
          </span>
        </p>
      )}
    </section>
  );
}
