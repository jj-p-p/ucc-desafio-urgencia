import { useState } from 'react';
import { Button } from '../components/Button.tsx';
import { DemoControls } from '../components/Demo.tsx';
import { DemoTools } from '../components/DemoTools.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { TextField } from '../components/fields.tsx';
import { Icon, type IconName } from '../components/Icon.tsx';
import { useNarrow } from '../hooks.ts';
import { dateLabel } from '../lib/format.ts';
import { runsAlone } from '../lib/health.ts';
import { waitingCount } from '../lib/pending.ts';
import { nextTheme, turnLink } from '../lib/preferences.ts';
import { hasCalls } from '../lib/queue.ts';
import * as T from '../lib/texts-views.ts';
import { callsLink, placeLink } from '../lib/view.ts';
import { type Extension, useTurn } from '../turn.ts';

/** Until when it goes, and the only place to extend it at any time. */
function TurnInfo({ primary }: { primary: boolean }) {
  const { board, extend, newTurn, stale, ended, close } = useTurn();
  const { reloj, turno } = board;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Extension | null>(null);
  const [copied, setCopied] = useState<'no' | 'si' | 'a_mano'>('no');
  const live = turno.datos === 'en_vivo';
  const link = `${location.origin}/${turnLink(turno.turno_id)}`;

  async function press() {
    if (busy) return;
    setBusy(true);
    setResult(await extend());
    setBusy(false);
  }

  return (
    <>
      <p>{T.DE14.text(reloj.inicio, reloj.fin, live)}</p>
      {!live && (
        <>
          <Button
            kind={primary ? 'primary' : undefined}
            off={stale || busy}
            aria-label={T.EXTEND_NAME(reloj.fin)}
            data-first=""
            onClick={press}
          >
            {T.BD.extend}
          </Button>
          <p className="muted">{T.TE19(reloj.fin)}</p>
          <p className="reserved-line" role="status" data-tone={result?.ok ? undefined : 'danger'}>
            {result?.message}
          </p>
        </>
      )}
      <div className="grid2">
        <a className="button" href={link} target="_blank" rel="noreferrer">
          {T.DE14.open}
        </a>
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied('si');
            } catch {
              // Without permission, or with a page that is not served over https.
              setCopied('a_mano');
            }
          }}
        >
          <span role="status">{copied === 'si' ? T.DE14.copied : T.BD.copyLink}</span>
        </Button>
        <Button
          onClick={() => {
            close();
            newTurn();
          }}
        >
          {T.BD.newTurn}
        </Button>
        {runsAlone(board) && reloj.estado === 'en_pausa' && !ended && <Resume />}
      </div>
      {copied === 'a_mano' && (
        <TextField
          label={T.COPY_BY_HAND}
          readOnly
          autoFocus
          value={link}
          onFocus={(event) => event.target.select()}
        />
      )}
    </>
  );
}

/** A turn without a bar to play it. */
function Resume() {
  const { clock, stale } = useTurn();
  return (
    <Button off={stale || clock.busy} onClick={clock.play}>
      {T.BD.resume}
    </Button>
  );
}

export function TurnDialog() {
  const { close } = useTurn();
  return (
    <Dialog title={T.DE14.title} onClose={close}>
      <TurnInfo primary />
      <div className="actions">
        <Button onClick={() => close()}>{T.BD.close}</Button>
      </div>
    </Dialog>
  );
}

/** Whoever is still here will not be in the new one. */
export function NewTurnDialog({ onLeave }: { onLeave: () => void }) {
  const { board, close, ended, extendHere } = useTurn();
  return (
    <Dialog title={T.BD.newTurn} onClose={close}>
      <p>{T.CF15(waitingCount(board))}</p>
      <div className="actions">
        <Button
          onClick={() => {
            close();
            onLeave();
          }}
        >
          {T.BD.newTurn}
        </Button>
        {ended ? (
          <Button
            kind="primary"
            data-first=""
            aria-label={T.EXTEND_NAME(board.reloj.fin)}
            onClick={() => {
              close(true);
              void extendHere();
            }}
          >
            {T.BD.extend}
          </Button>
        ) : (
          <Button kind="primary" data-first="" onClick={() => close()}>
            {T.BD.stay}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

export function MoreDialog() {
  const { board, close, open, stale, retry, theme, setTheme, demoOpen, setDemoOpen } = useTurn();
  const narrow = useNarrow();
  const { turno, reloj } = board;
  const hasDemo = turno.datos !== 'en_vivo';
  return (
    <Dialog title={T.UI1.more} size="sheet" className="more-sheet" onClose={close}>
      <div className="scroll">
        {stale && (
          <Button onClick={retry} aria-label={T.UI4.name}>
            {T.UI4.retry}
          </Button>
        )}
        <section className="menu">
          <Button
            data-first=""
            off={stale}
            onClick={() => {
              close();
              open({ tipo: 'hecho', draft: {} });
            }}
          >
            {T.BD.pastFact}
          </Button>
          <a
            className="button"
            href={placeLink('personal') + turnLink(turno.turno_id)}
            target="_blank"
            rel="noreferrer"
          >
            {T.UI1.staff}
          </a>
          {hasCalls(board) && (
            <a
              className="button"
              href={callsLink(turno.codigo_llamados)}
              target="_blank"
              rel="noreferrer"
            >
              {T.UI1.waiting}
            </a>
          )}
          <Button onClick={() => setTheme(nextTheme(theme))}>
            <Icon name={{ sistema: 'system', claro: 'sun', oscuro: 'moon' }[theme] as IconName} />
            {T.UI2[theme]}
          </Button>
        </section>
        <section>
          <h3>{T.DE14.title}</h3>
          {narrow && <p>{dateLabel(reloj.hora)}</p>}
          <TurnInfo primary={false} />
        </section>
        {hasDemo && (
          <section>
            <h3>{T.DE1}</h3>
            {narrow ? (
              <>
                <DemoControls />
                <DemoTools />
              </>
            ) : (
              <Button role="switch" aria-checked={demoOpen} onClick={() => setDemoOpen(!demoOpen)}>
                <span className="switch" aria-hidden="true" />
                {T.SHOW_BAR}
              </Button>
            )}
          </section>
        )}
        {narrow && <p className="muted">{T.TX1}</p>}
      </div>
      <div className="actions">
        <Button onClick={() => close()}>{T.BD.close}</Button>
      </div>
    </Dialog>
  );
}
