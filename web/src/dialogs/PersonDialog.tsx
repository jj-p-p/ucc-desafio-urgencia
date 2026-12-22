import { type ReactNode, useCallback, useState } from 'react';
import type {
  AssignmentView,
  EpisodeView,
  LocalDateTime,
  LogEntryView,
  PatientResponse,
  QueueRow,
} from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { CategoryBadge, ErrorState, Notice, Sentence } from '../components/pieces.tsx';
import { ReceiptLine } from '../components/ReceiptLine.tsx';
import { useRowAction } from '../components/rowActions.ts';
import { UnclearContent } from '../components/Unclear.tsx';
import { useDetail } from '../hooks.ts';
import { durationLabel, hourLabel } from '../lib/format.ts';
import { ATTEMPT_LABEL, LOG_LABEL, STAGE_LABEL } from '../lib/labels.ts';
import { actionOf, boxOf, hasCalls, marksOf } from '../lib/queue.ts';
import { noticeText, requestText, visitOfRequest } from '../lib/requests.ts';
import * as T from '../lib/texts-views.ts';
import { useOrder, useTurn } from '../turn.ts';
import { Failure, usePerson } from './shared.tsx';

function Facts({ rows }: { rows: readonly (readonly [string, ReactNode] | null | false)[] }) {
  const present = rows.filter((row) => row !== null && row !== false);
  return (
    <dl className="facts">
      {present.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function PlaceInQueue({ row }: { row: QueueRow }) {
  const { board, ended, refused } = useTurn();
  const { espera_min, objetivo_min, excedido_min, categoria_triage } = row;
  const marks = marksOf(row, { board, ended, refused }).filter(({ raised }) => !raised);
  return (
    <section>
      <h3>{T.UI19(row.posicion)}</h3>
      <Facts
        rows={[
          [T.UI42.wait, durationLabel(espera_min)],
          [T.UI42.goal, categoria_triage === 1 ? T.UI42.now : `${objetivo_min} min`],
          excedido_min > 0
            ? [
                T.UI42.over,
                <b key="over" className="err">
                  {durationLabel(excedido_min)}
                </b>,
              ]
            : categoria_triage !== 1 && [T.UI42.left, `${objetivo_min - espera_min} min`],
          row.escalada && [T.UI42.as, `C${row.categoria_efectiva}`],
        ]}
      />
      {row.motivo && <p className="muted">{capital(row.motivo)}.</p>}
      {marks.map(({ text, tone }) => (
        <p key={text} className={tone === 'warning' ? 'pending' : 'muted'}>
          <Sentence>{capital(text)}</Sentence>
        </p>
      ))}
    </section>
  );
}

/** Everything that can be done with this person now, besides the filled button. */
function Actions({ patient, isIn }: { patient: string; isIn: 'cola' | 'triage' | 'box' }) {
  const { board, open, close, leaveNow, ended, refused, stale } = useTurn();
  const act = useRowAction();
  const { row, untriaged, care } = usePerson(patient);
  const button = (text: string, run: () => void) => (
    <Button key={text} off={stale} onClick={run}>
      {text}
    </Button>
  );
  const buttons: ReactNode[] = [];
  if (isIn === 'cola' && row) {
    const step = actionOf(row, { board, ended, refused });
    const { llamado, visita, asignacion } = row;
    if (!ended) {
      const choosing = step.tipo === 'pasar';
      if (!choosing)
        buttons.push(button(T.BF.choose, () => act(row, { tipo: 'pasar', box: null })));
      if (choosing && !asignacion) {
        buttons.push(button(T.BF.ask, () => act(row, { tipo: 'pedir', box: null })));
      }
      if (asignacion?.estado === 'pendiente_de_box') {
        buttons.push(button(T.BS.retry, () => act(row, { tipo: 'reintentar', box: null })));
      }
      if (llamado) {
        buttons.push(
          button(T.BS.called(llamado.vez, llamado.minutos), () =>
            open({ tipo: 'llamado', paciente: patient, visita, llamado }),
          ),
        );
      } else if (hasCalls(board) && boxOf(row)) {
        buttons.push(button(T.BS.call, () => act(row, { tipo: 'llamar', box: null })));
      }
    }
    if (!ended || row.evento_anulable) {
      buttons.push(
        button(T.BD.changeCategory, () => open({ tipo: 'categoria', paciente: patient })),
      );
    }
  }
  if (isIn === 'box' && care) {
    if (!ended) {
      buttons.push(
        button(T.OUT.hospitalizacion, () => {
          leaveNow(care, 'hospitalizacion');
          close(true);
        }),
      );
    }
    if (care.evento_anulable) {
      buttons.push(button(T.BD.correct, () => open({ tipo: 'corregir', paciente: patient })));
    }
  }
  if (isIn === 'triage' && untriaged?.evento_anulable) {
    const { evento_anulable: evento } = untriaged;
    buttons.push(
      button(T.BD.annulArrival, () => open({ tipo: 'anular_llegada', paciente: patient, evento })),
    );
  }
  if (isIn !== 'box' && hasCalls(board)) {
    buttons.push(button(T.BD.giveCode, () => open({ tipo: 'codigo', paciente: patient })));
  }
  if (!ended) {
    buttons.push(
      <Button
        key="past"
        kind="link"
        off={stale}
        onClick={() => open({ tipo: 'hecho', draft: { paciente_id: patient } })}
      >
        {T.BD.pastFact}
      </Button>,
    );
  }
  return <div className="actions start">{buttons}</div>;
}

function Visit({ visit, now }: { visit: EpisodeView; now: LocalDateTime }) {
  const at = (value: LocalDateTime | null) => (value ? hourLabel(value, now) : null);
  const row = (name: string, value: string | null) => (value ? ([name, value] as const) : null);
  const triage = at(visit.hora_triage);
  return (
    <section>
      <h3>{T.UI20(visit.episodio, STAGE_LABEL[visit.etapa])}</h3>
      <Facts
        rows={[
          row(T.UI21.arrival, at(visit.hora_llegada)),
          row(T.UI21.triage, triage && `C${visit.categoria_triage}, ${triage}`),
          row(T.UI21.raised, at(visit.hora_escalamiento)),
          row(T.UI21.care, at(visit.hora_atencion)),
          row(T.UI21.box, visit.box),
          row(T.UI21.out, at(visit.hora_cierre)),
        ]}
      />
    </section>
  );
}

interface RequestProps {
  request: AssignmentView;
  visits: readonly EpisodeView[];
}

function Request({ request, visits }: RequestProps) {
  const { api, board, ended, tell, stale } = useTurn();
  const { busy, send } = useOrder();
  const [failure, setFailure] = useState<string | null>(null);
  const { estado, box, paciente_id, clave } = request;

  async function review() {
    setFailure(null);
    const result = await send(
      () => api.confirmRelease(board.turno.turno_id, clave),
      null,
      paciente_id,
    );
    if (!result) return;
    if (!result.ok) return setFailure(result.message);
    tell({ text: T.RC16(box ?? '', paciente_id) });
    // The button is about to go away and it had the focus.
    document.getElementById(PANEL_TITLE)?.focus();
  }

  return (
    <section>
      <h3>{T.UI22.title}</h3>
      <p>
        <Sentence>
          {noticeText(board, request) ??
            requestText(request, visitOfRequest(request, visits), ended)}
        </Sentence>
      </p>
      <Facts
        rows={[
          [T.UI22.asked, hourLabel(request.solicitada_en, board.reloj.hora)],
          [T.UI22.attempts, T.UI23(request.intentos_totales, request.rondas)],
          request.ultimo_resultado && [T.UI22.last, ATTEMPT_LABEL[request.ultimo_resultado]],
        ]}
      />
      {estado === 'box_sin_uso' && box && (
        <Button off={busy || stale} onClick={review}>
          {T.BD.reviewed(box)}
        </Button>
      )}
      <Failure message={failure} />
    </section>
  );
}

function History({ entries, now }: { entries: readonly LogEntryView[]; now: LocalDateTime }) {
  const corrected = new Set(entries.map(({ corrige }) => corrige));
  return (
    <section>
      <h3>{T.PANEL.history}</h3>
      <ul className="log">
        {entries.toReversed().map((entry) => {
          const { secuencia, hora, tipo, detalle, registrada_a_las, origen } = entry;
          const notes = [
            registrada_a_las !== hora && T.UI25(hourLabel(registrada_a_las, now)),
            corrected.has(secuencia) && T.UI26,
            origen && T.SI10[origen],
          ].filter(Boolean);
          return (
            <li key={secuencia} data-inactive={corrected.has(secuencia) || undefined}>
              <time className="muted" dateTime={hora}>
                {hourLabel(hora, now)}
              </time>
              <span className="what">
                <Sentence>{detalle || LOG_LABEL[tipo]}</Sentence>
                <small>{[detalle && LOG_LABEL[tipo], ...notes].filter(Boolean).join(' · ')}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PANEL_TITLE = 'panel-persona';

/** The one thing to do with this person, in the fixed foot. */
function MainAction({ patient }: { patient: string }) {
  const { board, open, close, leaveNow, ended, refused, stale } = useTurn();
  const act = useRowAction();
  const { row, untriaged, care } = usePerson(patient);
  const primary = (text: string, run: () => void) => (
    <Button kind="primary" off={stale} onClick={run}>
      {text}
    </Button>
  );
  if (ended) {
    return primary(T.BD.pastFact, () => {
      if (row) return act(row, { tipo: 'con_hora', box: null });
      open({
        tipo: 'hecho',
        draft: {
          paciente_id: patient,
          ...(care && { hecho: 'alta' }),
          ...(untriaged && { hecho: 'triage' }),
        },
      });
    });
  }
  if (row) {
    const step = actionOf(row, { board, ended, refused });
    return (
      <Button
        kind={step.tipo === 'mover' ? 'admit' : 'primary'}
        off={stale || step.tipo === 'buscando'}
        onClick={() => {
          act(row, step);
          if (step.tipo === 'mover') close(true);
        }}
      >
        {step.text}
      </Button>
    );
  }
  if (care) {
    return (
      <Button
        kind="discharge"
        off={stale}
        onClick={() => {
          leaveNow(care, 'alta');
          close(true);
        }}
      >
        {T.OUT.alta}
      </Button>
    );
  }
  if (untriaged) return primary(T.BD.triage, () => open({ tipo: 'triage', paciente: patient }));
  return null;
}

export function PersonDetail({ data }: { data: PatientResponse }) {
  const { board, stale, open } = useTurn();
  const { paciente_id: patient, episodios, asignaciones, historial } = data;
  const { row, untriaged, care, unclear } = usePerson(patient);
  const now = board.reloj.hora;
  let isIn: 'cola' | 'triage' | 'box' | null = null;
  if (row) isIn = 'cola';
  else if (care) isIn = 'box';
  else if (untriaged) isIn = 'triage';
  const last = episodios.at(-1);
  const left = isIn === null && last?.hora_cierre != null && last.box !== null;
  return (
    <>
      {unclear && (
        <section>
          <h3>{T.PANEL.unclear}</h3>
          <Notice>
            <UnclearContent row={unclear} />
          </Notice>
        </section>
      )}
      {row && <PlaceInQueue row={row} />}
      {isIn && <Actions patient={patient} isIn={isIn} />}
      {left && data.evento_anulable && last?.box && (
        <div className="actions start">
          <Button
            off={stale}
            onClick={() =>
              open({
                tipo: 'anular_salida',
                paciente: patient,
                box: last.box ?? '',
                evento: data.evento_anulable ?? '',
              })
            }
          >
            {T.BD.annulDischarge}
          </Button>
        </div>
      )}
      {episodios.toReversed().map((visit) => (
        <Visit key={visit.episodio} visit={visit} now={now} />
      ))}
      {asignaciones.toReversed().map((request) => (
        <Request key={request.clave} request={request} visits={episodios} />
      ))}
      <History entries={historial} now={now} />
    </>
  );
}

/** Stays open while the person changes place: whoever looks at it does not lose it. */
export function PersonDialog({ patient }: { patient: string }) {
  const { api, board, close, stale, retry, receipt, refusal, health } = useTurn();
  const turnId = board.turno.turno_id;
  const load = useCallback(() => api.patient(turnId, patient), [api, turnId, patient]);
  // Opened while offline, it completes by itself when the connection is back.
  const detail = useDetail(load, `${board.arranque}:${board.version}:${stale}`);
  const { row, care } = usePerson(patient);
  const { data } = detail;
  const stage = data?.episodios.at(-1)?.etapa;
  const category = row?.categoria_triage ?? care?.categoria_triage;

  // The answer to what is done here is given here: an earlier one would be read as this one.
  const [openedWith] = useState(receipt);

  return (
    <Dialog
      title={
        <span id={PANEL_TITLE} tabIndex={-1}>
          {patient}
        </span>
      }
      aside={
        <>
          {category && <CategoryBadge category={category} />}
          <span className="muted">{stage && STAGE_LABEL[stage]}</span>
        </>
      }
      size="sheet"
      onClose={close}
    >
      <div className="scroll">
        {stale && (
          <Notice>
            {T.FR4_PANEL}{' '}
            <Button kind="link" onClick={retry} aria-label={T.UI4.name}>
              {T.UI4.retry}
            </Button>
          </Notice>
        )}
        {health === 'terminado' && <p className="pending">{T.FR1_SHORT}</p>}
        <Failure message={refusal} />
        {receipt && receipt !== openedWith && (
          <div className="notice" data-tone="success" role="status">
            <ReceiptLine />
          </div>
        )}
        {detail.error && !stale && <ErrorState message={detail.error} onRetry={detail.retry} />}
        {data ? (
          <PersonDetail data={data} />
        ) : (
          !detail.error && <div className="empty">{T.UI27}</div>
        )}
      </div>
      <div className="actions">
        <Button data-first="" onClick={() => close()}>
          {T.BD.close}
        </Button>
        {data && <MainAction patient={patient} />}
      </div>
    </Dialog>
  );
}
