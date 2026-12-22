import { useCallback, useEffect, useRef } from 'react';
import type {
  AssignmentView,
  Board,
  EpisodeView,
  LocalDateTime,
  LogEntryView,
  PatientResponse,
} from '../../../../src/contract.ts';
import type { Api } from '../../lib/api.ts';
import { timeLabel } from '../../lib/format.ts';
import { useAction, useDetail } from '../hooks.ts';
import { ATTEMPT_LABEL, LOG_LABEL, STAGE_LABEL } from '../lib/labels.ts';
import { AssignAction } from './AssignAction.tsx';
import { ConnectionNotice } from './ConnectionNotice.tsx';
import { Icon } from './Icon.tsx';
import { BoxStatus, CategoryBadge, ErrorState, WaitStatus, WaitTime } from './pieces.tsx';

function Episode({ episode, now }: { episode: EpisodeView; now: LocalDateTime }) {
  const steps: Array<[string, LocalDateTime | null]> = [
    ['Llegada', episode.hora_llegada],
    ['Triage', episode.hora_triage],
    ['Escalamiento', episode.hora_escalamiento],
    ['Inicio de atención', episode.hora_atencion],
    ['Cierre', episode.hora_cierre],
  ];
  return (
    <section className="panel-block">
      <h3>
        Visita {episode.episodio}: {STAGE_LABEL[episode.etapa].toLowerCase()}{' '}
        {episode.categoria_efectiva && <CategoryBadge category={episode.categoria_efectiva} />}
      </h3>
      <dl className="facts">
        {steps.map(
          ([label, time]) =>
            time && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{timeLabel(time, now)}</dd>
              </div>
            ),
        )}
        {episode.box && (
          <div>
            <dt>Box de atención</dt>
            <dd>{episode.box}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

interface AssignmentProps {
  assignment: AssignmentView;
  now: LocalDateTime;
  onRelease: (key: string) => Promise<unknown>;
}

function Assignment({ assignment, now, onRelease }: AssignmentProps) {
  const { busy, error, run } = useAction();

  async function release() {
    if (busy || !(await run(() => onRelease(assignment.clave)))) return;
    // El botón está por desaparecer y se llevaría el foco.
    document.getElementById('panel-titulo')?.focus();
  }

  return (
    <section className="panel-block">
      <h3>Solicitud de box</h3>
      {assignment.estado === 'cerrada' ? (
        <p>Cerrada{assignment.box && `, con ${assignment.box}`}.</p>
      ) : (
        <BoxStatus assignment={assignment} />
      )}
      <dl className="facts">
        <div>
          <dt>Pedida</dt>
          <dd>{timeLabel(assignment.solicitada_en, now)}</dd>
        </div>
        <div>
          <dt>Intentos</dt>
          <dd>
            {assignment.intentos_totales} en {assignment.rondas}{' '}
            {assignment.rondas === 1 ? 'ronda' : 'rondas'}
          </dd>
        </div>
        {assignment.ultimo_resultado && (
          <div>
            <dt>Último resultado</dt>
            <dd>{ATTEMPT_LABEL[assignment.ultimo_resultado]}</dd>
          </div>
        )}
      </dl>
      {assignment.estado === 'box_sin_uso' && (
        <>
          <p>
            {assignment.box} quedó reservado para {assignment.paciente_id}. Libéralo en el sistema
            de camas y confírmalo aquí.
          </p>
          <button type="button" className="button" aria-disabled={busy} onClick={release}>
            Ya liberé {assignment.box}
          </button>
        </>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function History({ entries, now }: { entries: readonly LogEntryView[]; now: LocalDateTime }) {
  const corrected = new Set(entries.map((entry) => entry.corrige));
  return (
    <section className="panel-block">
      <h3>Historial</h3>
      <ol className="history">
        {entries.map((entry) => (
          <li key={entry.secuencia} data-inactive={corrected.has(entry.secuencia)}>
            <time dateTime={entry.hora}>{timeLabel(entry.hora, now)}</time>
            <div>
              <strong>{LOG_LABEL[entry.tipo]}</strong>
              <p>{entry.detalle}</p>
              {entry.registrada_a_las !== entry.hora && (
                <p className="secondary">
                  Registrado a las {timeLabel(entry.registrada_a_las, now)}
                </p>
              )}
              {corrected.has(entry.secuencia) && (
                <p className="secondary">Sin efecto por una corrección posterior</p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface PatientDetailProps {
  patient: PatientResponse;
  board: Board;
  onRequest: (patientId: string) => Promise<unknown>;
  onRelease: (key: string) => Promise<unknown>;
}

export function PatientDetail({ patient, board, onRequest, onRelease }: PatientDetailProps) {
  const now = board.reloj.hora;
  const row = board.cola.find(({ paciente_id }) => paciente_id === patient.paciente_id);
  const unresolved = board.por_aclarar.find(
    ({ paciente_id }) => paciente_id === patient.paciente_id,
  );
  return (
    <>
      {unresolved && <p className="panel-warning">{unresolved.mensaje}</p>}
      {row && (
        <section className="panel-block panel-now">
          <h3>Lugar {row.posicion} de la cola</h3>
          <WaitTime row={row} />
          <WaitStatus row={row} />
          <AssignAction
            patientId={row.paciente_id}
            assignment={row.asignacion}
            emphasis="primary"
            onRequest={onRequest}
          />
        </section>
      )}
      {patient.episodios.toReversed().map((episode) => (
        <Episode key={episode.episodio} episode={episode} now={now} />
      ))}
      {patient.asignaciones.toReversed().map((assignment) => (
        <Assignment
          key={assignment.clave}
          assignment={assignment}
          now={now}
          onRelease={onRelease}
        />
      ))}
      <History entries={patient.historial} now={now} />
    </>
  );
}

interface PatientPanelProps {
  api: Pick<Api, 'patient' | 'confirmRelease'>;
  board: Board;
  patientId: string;
  /** Desde cuándo no hay conexión, o null. El panel puede tapar el aviso de la página. */
  staleSince: number | null;
  onRequest: (patientId: string) => Promise<unknown>;
  onRetry: () => void;
  onClose: () => void;
}

export function PatientPanel(props: PatientPanelProps) {
  const { api, board, patientId, staleSince, onRequest, onRetry, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  /** Seleccionar texto y soltar fuera también termina en un clic sobre el diálogo. */
  const pressedOutside = useRef(false);
  const turnId = board.turno.turno_id;
  const load = useCallback(() => api.patient(turnId, patientId), [api, turnId, patientId]);
  const { data, error, retry } = useDetail(load, `${board.arranque}:${board.version}`);

  // El diálogo modal nativo da lo que exige el teclado: foco dentro, Escape y volver a la fila.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  // Al volver la conexión desaparece su aviso, quizá con el foco en «Reintentar».
  useEffect(() => {
    if (staleSince === null && document.activeElement === document.body) {
      document.getElementById('panel-titulo')?.focus();
    }
  }, [staleSince]);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: con teclado se cierra con Escape o con el botón.
    <dialog
      ref={dialog}
      className="panel"
      aria-labelledby="panel-titulo"
      onClose={onClose}
      onPointerDown={(event) => {
        pressedOutside.current = event.target === dialog.current;
      }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="panel-content">
        <header>
          <h2 id="panel-titulo" tabIndex={-1}>
            {patientId}
          </h2>
          <button type="button" className="button" onClick={() => dialog.current?.close()}>
            <Icon name="close" />
            Cerrar
          </button>
        </header>
        {error && <ErrorState message={error} onRetry={retry} />}
        {data ? (
          <PatientDetail
            patient={data}
            board={board}
            onRequest={onRequest}
            onRelease={(key) => api.confirmRelease(turnId, key)}
          />
        ) : (
          !error && <p className="empty">Cargando.</p>
        )}
      </div>
      {staleSince !== null && <ConnectionNotice since={staleSince} onRetry={onRetry} />}
    </dialog>
  );
}
