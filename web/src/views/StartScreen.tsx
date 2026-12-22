import { type SubmitEvent, useEffect, useState } from 'react';
import type { CreateTurnRequest } from '../../../src/contract.ts';
import { Button } from '../components/Button.tsx';
import { Options, TextField } from '../components/fields.tsx';
import { Icon } from '../components/Icon.tsx';
import { Notice } from '../components/pieces.tsx';
import { TITLE_ID } from '../hooks.ts';
import { ApiError, errorText } from '../lib/api.ts';
import { toLocalDateTime } from '../lib/format.ts';
import * as T from '../lib/texts-views.ts';

interface StartScreenProps {
  /** The turn this tab was showing does not exist any more. */
  expired: boolean;
  /** Coming from a turn: whatever had the focus is gone, so the title takes it. */
  arrived: boolean;
  onCreate: (request: CreateTurnRequest) => Promise<unknown>;
  /** With a turn still open, the way back to it. */
  onBack?: (() => void) | undefined;
}

type Decides = 'persona' | 'simulacion';
const DECIDES: readonly Decides[] = ['persona', 'simulacion'];

/** The signals of the board, looking as they do there. */
function Legend() {
  return (
    <section className="full" aria-labelledby="leyenda">
      <h2 id="leyenda">{T.UI37}</h2>
      <ul className="signals">
        <li className="card">
          <b className="next">{T.ET3}</b>
          <p>{T.UI38}</p>
        </li>
        <li className="card">
          <span className="over">
            <Icon name="clock" />
            {T.UI39.sample}
          </span>
          <p>{T.UI39.text}</p>
        </li>
        <li className="card">
          <b>{T.ET4(2)}</b>
          <p>{T.UI40}</p>
        </li>
        <li className="card">
          <b className="pending">{T.ET5}</b>
          <p>{T.UI41}</p>
        </li>
      </ul>
    </section>
  );
}

function createError(error: unknown): string {
  const wait = error instanceof ApiError ? error.retryAfterSeconds : null;
  if (error instanceof ApiError && error.code === 'demasiadas_solicitudes' && wait) {
    return T.IN4(Math.ceil(wait / 60));
  }
  return errorText(error);
}

export function StartScreen({ expired, arrived, onCreate, onBack }: StartScreenProps) {
  useEffect(() => {
    if (arrived) document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [arrived]);
  const [opening, setOpening] = useState<CreateTurnRequest['datos'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState(() => toLocalDateTime(new Date()));
  const [seed, setSeed] = useState('');
  const [decides, setDecides] = useState<Decides>('persona');

  async function create(request: CreateTurnRequest) {
    if (opening) return;
    setOpening(request.datos);
    setError(null);
    try {
      await onCreate(seed === '' ? request : { ...request, semilla: Number(seed) });
    } catch (failure) {
      setError(createError(failure));
    } finally {
      setOpening(null);
    }
  }

  function createEmpty(event: SubmitEvent) {
    event.preventDefault();
    void create({ datos: 'vacio', inicio: startsAt });
  }

  const label = (datos: CreateTurnRequest['datos'], text: string) =>
    opening === datos ? T.UI36 : text;
  const off = opening !== null;
  return (
    <div className="home-page">
      <header className="header" data-health="ok">
        <div className="title">
          <b>Urgencia</b>
          <span>{T.SI3}</span>
        </div>
      </header>
      <main className="home">
        <div className="full lead">
          <h1 id={TITLE_ID} tabIndex={-1}>
            {T.UI28}
          </h1>
          <p>{T.UI29}</p>
        </div>
        {expired && (
          <div className="full" role="status">
            <Notice>{T.IN3}</Notice>
          </div>
        )}
        {error && (
          <div className="full">
            <Notice tone="danger" urgent>
              {error}
            </Notice>
          </div>
        )}
        {onBack && (
          <div className="full">
            <Button onClick={onBack}>{T.UI30}</Button>
          </div>
        )}
        <section className="card full" aria-labelledby="inicio-jornada">
          <h2 id="inicio-jornada">{T.START_TITLE.day}</h2>
          <p>{T.UI31}</p>
          <Button kind="primary" off={off} onClick={() => create({ datos: 'oficial' })}>
            {label('oficial', T.IN1.day)}
          </Button>
        </section>
        <section className="card full" aria-labelledby="inicio-simulado">
          <h2 id="inicio-simulado">{T.START_TITLE.simulated}</h2>
          <p>{T.UI45}</p>
          <Options
            legend="Quién pasa a las personas a un box"
            className="choices"
            optionClass="choice"
            value={decides}
            onChange={setDecides}
            options={DECIDES.map((value) => ({
              value,
              content: (
                <>
                  <b>{T.SI2[value]}</b>
                  <span>{T.SI5[value]}</span>
                </>
              ),
            }))}
          />
          <Button off={off} onClick={() => create({ datos: 'simulada', decide: decides })}>
            {label('simulada', T.IN1.simulated)}
          </Button>
        </section>
        <section className="card full" aria-labelledby="inicio-vacio">
          <h2 id="inicio-vacio">{T.START_TITLE.live}</h2>
          <p>{T.UI32}</p>
          <Button
            kind="link"
            off={off}
            onClick={() => create({ datos: 'en_vivo', inicio: toLocalDateTime(new Date()) })}
          >
            {label('en_vivo', T.IN1.live)}
          </Button>
          <details>
            <summary>
              <Icon name="down" />
              {T.UI33.title}
            </summary>
            <p>{T.UI33.text}</p>
            <form className="line" onSubmit={createEmpty}>
              <TextField
                label={T.UI34.start}
                type="datetime-local"
                required
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
              <Button submit off={off}>
                {label('vacio', T.UI34.open)}
              </Button>
            </form>
          </details>
          <details>
            <summary>
              <Icon name="down" />
              {T.UI35.title}
            </summary>
            <TextField
              label={T.UI35.seed}
              type="number"
              min="0"
              step="1"
              value={seed}
              onChange={(event) => setSeed(event.target.value)}
            />
          </details>
        </section>
        <Legend />
      </main>
    </div>
  );
}
