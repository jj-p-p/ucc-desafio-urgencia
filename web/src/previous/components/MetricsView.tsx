import { useCallback } from 'react';
import type { MetricsResponse } from '../../../../src/contract.ts';
import type { Api } from '../../lib/api.ts';
import { useDetail } from '../hooks.ts';
import { CategoryBadge, ErrorState } from './pieces.tsx';

const minutes = (value: number | null) => (value === null ? 'Sin datos' : `${value} min`);
const seconds = (value: number | null) =>
  value === null ? 'Sin datos' : `${(value / 1_000).toFixed(1).replace('.', ',')} s`;

export function MetricsView({ metrics }: { metrics: MetricsResponse }) {
  const { eventos, camas } = metrics;
  return (
    <div className="metrics">
      <table>
        <caption>Espera desde el triage hasta la atención, por categoría de triage</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Categoría</span>
            </th>
            <th scope="col">Atendidos</th>
            <th scope="col">Fuera de objetivo</th>
            <th scope="col">Mediana</th>
            <th scope="col">
              <abbr title="Nueve de cada diez esperaron esto o menos">P90</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {metrics.esperas.map((row) => (
            <tr key={row.categoria}>
              <th scope="row">
                <CategoryBadge category={row.categoria} />
              </th>
              <td>{row.atendidos}</td>
              <td>{row.atendidos_fuera_de_objetivo}</td>
              <td>{minutes(row.espera_mediana_min)}</td>
              <td>{minutes(row.espera_p90_min)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="facts">
        <div>
          <dt>Eventos recibidos</dt>
          <dd>{eventos.recibidos}</dd>
        </div>
        <div>
          <dt>Aceptados, repetidos, rechazados</dt>
          <dd>
            {eventos.aceptados}, {eventos.duplicados}, {eventos.rechazados}
          </dd>
        </div>
        <div>
          <dt>Escalamientos</dt>
          <dd>{metrics.escalamientos}</dd>
        </div>
        <div>
          <dt>Alertas de saturación</dt>
          <dd>{metrics.alertas_saturacion}</dd>
        </div>
        <div>
          <dt>Solicitudes de box</dt>
          <dd>{camas.solicitudes}</dd>
        </div>
        <div>
          <dt>Intentos, de ellos reintentos</dt>
          <dd>
            {camas.intentos}, {camas.reintentos}
          </dd>
        </div>
        <div>
          <dt>Rondas sin resultado</dt>
          <dd>
            {camas.rondas_agotadas} de {camas.rondas}
          </dd>
        </div>
        <div>
          <dt>Pendiente más antigua</dt>
          <dd>{minutes(camas.pendiente_mas_antiguo_min)}</dd>
        </div>
        <div>
          <dt>Hasta confirmar box, mediana y p95</dt>
          <dd>
            {seconds(camas.hasta_box_ms.mediana)}, {seconds(camas.hasta_box_ms.p95)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

interface LiveMetricsProps {
  api: Pick<Api, 'metrics'>;
  turnId: string;
  version: string;
}

export function LiveMetrics({ api, turnId, version }: LiveMetricsProps) {
  const load = useCallback(() => api.metrics(turnId), [api, turnId]);
  const { data, error, retry } = useDetail(load, version);
  return (
    <>
      {error && <ErrorState message={error} onRetry={retry} />}
      {data ? (
        <MetricsView metrics={data} />
      ) : (
        !error && <p className="empty">Cargando métricas.</p>
      )}
    </>
  );
}
