import { useState } from 'react';
import type { Board } from '../../../../src/contract.ts';
import type { Api } from '../../lib/api.ts';
import { ConnectedContext, useKeptFocus } from '../hooks.ts';
import type { View } from '../lib/preferences.ts';
import { AlertBand } from './AlertBand.tsx';
import { ConnectionNotice } from './ConnectionNotice.tsx';
import { DemoControls } from './DemoControls.tsx';
import { ExceededList } from './ExceededList.tsx';
import { AlertList, EventLog, UnresolvedList, UntriagedList } from './lists.tsx';
import { LiveMetrics } from './MetricsView.tsx';
import { NextPatientCard } from './NextPatientCard.tsx';
import { PatientPanel } from './PatientPanel.tsx';
import { EmptyState } from './pieces.tsx';
import { QueueTable } from './QueueTable.tsx';
import { SummaryStrip } from './SummaryStrip.tsx';

interface DashboardProps {
  api: Api;
  board: Board;
  /** Desde cuándo no hay conexión, o null si los datos están al día. */
  staleSince: number | null;
  view: View;
  onBoard: (board: Board) => void;
  /** El puntero se mueve sobre la cola: conviene no cambiarla todavía. */
  onPointer: () => void;
  onRetry: () => void;
  onNewTurn: () => void;
}

/** Accesos a lo que en pantallas angostas queda debajo de la cola. */
function SectionNav({ board }: { board: Board }) {
  const current = board.alertas.filter((alert) => alert.vigente).length;
  return (
    <nav className="section-nav" aria-label="Secciones">
      {board.por_aclarar.length > 0 && (
        <a href="#por-aclarar">Por aclarar ({board.por_aclarar.length})</a>
      )}
      <a href="#demostracion">Demo</a>
      <a href="#esperando-triage">Triage ({board.esperando_triage.length})</a>
      <a href="#alertas">Alertas ({current})</a>
    </nav>
  );
}

function EmptyQueue({ reloj }: Board) {
  const waiting = reloj.estado === 'en_pausa' && reloj.eventos_por_reproducir > 0;
  return (
    <EmptyState>
      No hay personas en la cola.
      {waiting && (
        <>
          {' '}
          Reproduce la jornada desde <a href="#demostracion">Demostración</a>.
        </>
      )}
    </EmptyState>
  );
}

export function Dashboard(props: DashboardProps) {
  const { api, board, staleSince, view, onBoard, onPointer, onRetry, onNewTurn } = props;
  const [selected, setSelected] = useState<string | null>(null);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const turnId = board.turno.turno_id;
  const room = view === 'sala';
  const now = board.reloj.hora;
  const keptFocus = useKeptFocus(board, staleSince);
  const requestBox = (patientId: string) => api.requestBox(turnId, patientId);
  // La pantalla de sala la mira gente que pasa: ahí los códigos no abren nada.
  const open = room ? undefined : setSelected;
  const request = room ? undefined : requestBox;

  function closePanel() {
    setSelected(null);
    // El navegador devuelve el foco a la fila. Si la persona ya salió de la cola, no tiene adónde.
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('dialog')) {
      document.getElementById('cola')?.focus();
    }
  }

  return (
    <ConnectedContext value={staleSince === null}>
      <div {...keptFocus}>
        <AlertBand alerts={board.alertas} queue={board.cola} onOpen={open} />
        {!room && <SectionNav board={board} />}
        <div className="layout">
          <main className="queue-area" onPointerMove={onPointer} onPointerDown={onPointer}>
            <NextPatientCard
              queue={board.cola}
              nextWithoutBox={board.siguiente_sin_box}
              onOpen={open}
              onRequest={request}
            />
            <ExceededList queue={board.cola} onOpen={open} />
            <section className="queue-section" aria-labelledby="cola">
              <div className="queue-head">
                <h2 id="cola" tabIndex={-1}>
                  Cola
                </h2>
                <SummaryStrip summary={board.resumen} />
              </div>
              {board.cola.length === 0 ? (
                <EmptyQueue {...board} />
              ) : (
                <QueueTable
                  queue={board.cola}
                  alerts={board.alertas}
                  onOpen={open}
                  onRequest={request}
                />
              )}
            </section>
          </main>
          {!room && (
            <aside className="side" aria-label="Seguimiento">
              <UnresolvedList rows={board.por_aclarar} now={now} onOpen={setSelected} />
              {/* Quienes esperan triage van después: al reproducir, esa lista crece y se achica
                  a cada momento y correría el botón «Pausar» bajo el puntero. */}
              <DemoControls api={api} board={board} onBoard={onBoard} onNewTurn={onNewTurn} />
              <UntriagedList rows={board.esperando_triage} now={now} onOpen={setSelected} />
              <AlertList rows={board.alertas} now={now} onOpen={setSelected} />
              <details className="section">
                <summary>
                  <h2>Eventos recibidos</h2>
                </summary>
                <EventLog rows={board.eventos_recientes} now={now} onOpen={setSelected} />
              </details>
              <details
                className="section"
                onToggle={(event) => setMetricsOpen(event.currentTarget.open)}
              >
                <summary>
                  <h2>Métricas</h2>
                </summary>
                {metricsOpen && (
                  <LiveMetrics
                    api={api}
                    turnId={turnId}
                    version={`${board.arranque}:${board.version}`}
                  />
                )}
              </details>
            </aside>
          )}
        </div>
        {staleSince !== null && <ConnectionNotice since={staleSince} onRetry={onRetry} />}
      </div>
      {selected && (
        <PatientPanel
          key={selected}
          api={api}
          board={board}
          patientId={selected}
          staleSince={staleSince}
          onRequest={requestBox}
          onRetry={onRetry}
          onClose={closePanel}
        />
      )}
    </ConnectedContext>
  );
}
