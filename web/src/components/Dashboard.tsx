import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  Board,
  CareRow,
  ClockCommand,
  ClockSpeed,
  DischargeType,
  QueueRow,
} from '../../../src/contract.ts';
import {
  type FocusPlace,
  focusPlace,
  restoreFocus,
  TITLE_ID,
  useAction,
  useHealth,
  useHeldBoard,
  useKeptFocus,
  usePlace,
} from '../hooks.ts';
import { type Api, ApiError, errorText } from '../lib/api.ts';
import { isEnded, runsAlone } from '../lib/health.ts';
import { heldChanges } from '../lib/held.ts';
import { pendingOf, turnNoticesOf, waitingCount } from '../lib/pending.ts';
import { dismissals, type KeyValueStorage, type Theme } from '../lib/preferences.ts';
import { boxOf, clashOf, type Done, UNDO_MS, withDone } from '../lib/queue.ts';
import type { ReadyState, Session } from '../lib/session.ts';
import { RECONNECTED } from '../lib/strip.ts';
import * as T from '../lib/texts.ts';
import { isWorkView, VIEW_NAME, type View } from '../lib/view.ts';
import {
  type DialogRequest,
  type Extension,
  failureText,
  type Receipt,
  type Turn,
  TurnProvider,
} from '../turn.ts';
import { QueueView } from '../views/QueueView.tsx';
import { DemoBar } from './Demo.tsx';
import { Header, Tabs } from './Header.tsx';
import {
  AnyDialog,
  BoxesView,
  HistoryView,
  loadMore,
  StaffScreen,
  TriageView,
  useMoreLoaded,
} from './later.ts';

const without = (board: Board, patient: string): Board => ({
  ...board,
  cola: board.cola.filter(({ paciente_id }) => paciente_id !== patient),
});

/** Dialogs open one over another: from the panel, moving somebody goes back to the panel. */
function useDialogs() {
  const [stack, setStack] = useState<readonly DialogRequest[]>([]);
  const current = useRef(stack);
  const place = useRef<FocusPlace | null>(null);
  const changed = useRef(false);
  const wasOpen = useRef(false);

  const set = useCallback((next: readonly DialogRequest[]) => {
    current.current = next;
    setStack(next);
  }, []);
  const open = useCallback(
    (dialog: DialogRequest) => {
      if (!place.current && document.activeElement) {
        place.current = focusPlace(document.activeElement);
        changed.current = false;
      }
      set([...current.current, dialog]);
    },
    [set],
  );
  const close = useCallback(
    (done = false) => {
      changed.current ||= done;
      set(current.current.slice(0, -1));
    },
    [set],
  );

  // After the native dialogs are gone, or they would take the focus back.
  useEffect(() => {
    if (stack.length > 0) {
      wasOpen.current = true;
      if (document.activeElement === document.body) {
        const titles = document.querySelectorAll<HTMLElement>('dialog[open] [data-title]');
        [...titles].at(-1)?.focus();
      }
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    restoreFocus(place.current, changed.current);
    place.current = null;
  }, [stack]);

  return { stack, open, close };
}

interface DashboardProps {
  api: Api;
  session: Session;
  state: ReadyState;
  tab: KeyValueStorage;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  onLeave: () => void;
}

export function Dashboard(props: DashboardProps) {
  const { api, session, state, tab, theme, setTheme, onLeave } = props;
  const { board, heard, seen, volvio } = state;
  const turnId = board.turno.turno_id;
  const [place, go] = usePlace();
  const { view, section } = place;
  const { stack, open, close } = useDialogs();
  const { list, still, shown, listProps, show } = useHeldBoard(board, stack.length > 0);
  const health = useHealth(board, heard);
  const pending = useMemo(() => pendingOf(board), [board]);
  const listPending = useMemo(() => pendingOf(list), [list]);
  const notices = useMemo(() => turnNoticesOf(board), [board]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const [demoOpen, setDemoOpen] = useState(true);
  const memory = useMemo(() => dismissals(tab, turnId), [tab, turnId]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => memory.read());
  const [speed, setSpeed] = useState<ClockSpeed>(runsAlone(board) ? 'real' : 1);
  const clock = useAction();
  const asking = useRef(new Set<string>());

  // An answer refers to one action: the next one takes its place.
  const tell = useCallback((next: Receipt | null) => {
    setReceipt(next);
    setRefusal(null);
  }, []);
  const refuse = useCallback((message: string | null) => setRefusal(message), []);

  /** What was just done here is shown at once, also in the list that stands still. */
  const showNow = useCallback(() => {
    const now = session.getState();
    if (now.fase === 'lista') show(now.board);
    return now.fase === 'lista' ? now.board : null;
  }, [session, show]);
  const onBoard = useCallback<Turn['onBoard']>(
    (next) => {
      session.accept(next);
      showNow();
    },
    [session, showNow],
  );
  const sync = useCallback(async () => {
    try {
      session.accept(await api.board(turnId));
    } catch {
      // The order was done; the board will arrive when there is a connection again.
      return null;
    }
    return showNow();
  }, [api, session, turnId, showNow]);

  /** The new board, without moving what somebody has under their hand. */
  const refresh = useCallback(async () => {
    try {
      session.accept(await api.board(turnId));
    } catch {
      // It will arrive when there is a connection again.
    }
  }, [api, session, turnId]);

  const ended = isEnded(board);
  const requestBox = useCallback(
    async (patient: string) => {
      if (asking.current.has(patient)) return;
      asking.current.add(patient);
      try {
        await api.requestBox(turnId, patient);
        setRefused((current) => new Set([...current].filter((code) => code !== patient)));
        tell({ text: T.RC7(patient), quiet: true });
      } catch (error) {
        const code = error instanceof ApiError ? error.code : null;
        const busy = code === 'demasiadas_solicitudes' || code === 'sin_capacidad';
        if (busy) setRefused((current) => new Set([...current, patient]));
        refuse(busy ? T.RZ14(patient) : failureText(error, null, patient));
      } finally {
        asking.current.delete(patient);
      }
      await refresh();
    },
    [api, turnId, tell, refuse, refresh],
  );

  // ---- One click, and a while to take it back
  const [done, setDone] = useState<readonly Done[]>([]);
  // Not under the hand: the rows below would jump to where the next click is going.
  useEffect(() => {
    const [oldest] = done;
    if (!oldest || still) return;
    const drop = () => setDone((all) => all.filter(({ at }) => Date.now() - at < UNDO_MS));
    const timer = setTimeout(drop, Math.max(0, oldest.at + UNDO_MS - Date.now()) + 20);
    return () => clearTimeout(timer);
  }, [done, still]);

  /** Orders of one click, never two at once for the same person. */
  const oneClick = useCallback(
    async (patient: string, fact: string | null, work: () => Promise<void>) => {
      if (asking.current.has(patient)) return;
      asking.current.add(patient);
      try {
        await work();
      } catch (error) {
        refuse(failureText(error, fact, patient));
        await sync();
      } finally {
        asking.current.delete(patient);
      }
    },
    [refuse, sync],
  );

  const moveNow = useCallback(
    (row: QueueRow, box: string) => {
      const { paciente_id: patient, visita, categoria_efectiva } = row;
      void oneClick(patient, T.STEP_TO(box), async () => {
        const answer = await api.care(turnId, patient, { visita, box });
        const { episodio, evento_anulable: event } = answer;
        const where = episodio?.box ?? box;
        const group = withDone(
          list.cola.filter((other) => other.categoria_efectiva === categoria_efectiva),
          done.filter((gone) => gone.row?.categoria_efectiva === categoria_efectiva),
        );
        const place = group.findIndex((entry) => entry.row.paciente_id === patient);
        const at = Date.now();
        setDone((all) => [
          ...all,
          { tipo: 'paso', paciente: patient, box: where, hour: null, event, row, place, at },
        ]);
        // Only this person leaves the list: nobody else moves because of a click.
        show((shown) => without(shown, patient));
        const hour = (episodio?.hora_atencion ?? '').slice(11, 16);
        tell({ text: T.RC3(patient, where, hour), quiet: true });
        await refresh();
      });
    },
    [api, turnId, list, done, show, tell, oneClick, refresh],
  );

  const leaveNow = useCallback(
    (care: CareRow, tipo: DischargeType) => {
      const { paciente_id: patient, visita, box } = care;
      void oneClick(patient, T.EXIT, async () => {
        const { evento_anulable: event } = await api.discharge(turnId, patient, { visita, tipo });
        const at = Date.now();
        setDone((all) => [
          ...all,
          { tipo: 'salida', paciente: patient, box, hour: null, event, row: null, place: 0, at },
        ]);
        tell({ text: `${T.WENT_OUT(patient)}.`, quiet: true });
        await sync();
      });
    },
    [api, turnId, tell, oneClick, sync],
  );

  const undo = useCallback(
    (gone: Done) => {
      const { paciente, event, box, tipo, row } = gone;
      if (!event) return;
      void oneClick(paciente, null, async () => {
        const { episodio } = await api.annul(turnId, event, { motivo: 'error_de_registro' });
        setDone((all) => all.filter((other) => other !== gone));
        if (tipo === 'salida') tell({ text: T.RC25(paciente, box) });
        else if (episodio?.etapa === 'en_atencion') tell({ text: T.RC26(paciente, box) });
        else tell({ text: T.RC21(paciente, row?.posicion ?? null) });
        await sync();
      });
    },
    [api, turnId, tell, oneClick, sync],
  );

  const callPerson = useCallback(
    async (patient: string, looked = false) => {
      const row = board.cola.find(({ paciente_id }) => paciente_id === patient);
      const box = row && boxOf(row);
      if (!row || !box || asking.current.has(patient)) return;
      const [inside] = clashOf(row, board).inside;
      if (inside && !looked) {
        tell({
          text: T.LL3(box, inside),
          action: { text: T.BS.call, run: () => void callPerson(patient, true) },
        });
        return;
      }
      asking.current.add(patient);
      const { visita } = row;
      try {
        const { llamado } = await api.call(turnId, patient, {
          visita,
          box,
          vez: row.llamado?.vez ?? 0,
        });
        tell({
          text: T.LL1(patient, box),
          ...(llamado && {
            action: {
              text: T.LL.annul,
              dialog: { tipo: 'llamado', paciente: patient, visita, llamado },
            },
          }),
        });
      } catch (error) {
        refuse(failureText(error, null, patient));
      } finally {
        asking.current.delete(patient);
      }
      await sync();
    },
    [api, board, turnId, tell, refuse, sync],
  );

  const extend = useCallback(async (): Promise<Extension> => {
    const button = runsAlone(board) ? T.BD.resume : T.DE3.play;
    try {
      const { board: next, cambio } = await api.extend(turnId, board.reloj.fin);
      onBoard(next);
      const { fin } = next.reloj;
      return { ok: true, message: cambio ? T.TE20(fin, ended, button) : T.TE21(fin) };
    } catch (error) {
      const lost = error instanceof ApiError && error.code === 'sin_conexion' && navigator.onLine;
      void sync();
      return { ok: false, message: lost ? T.TE23 : errorText(error) };
    }
  }, [api, board, ended, turnId, onBoard, sync]);

  const extendHere = useCallback(async () => {
    const { ok, message } = await extend();
    if (ok) tell({ text: message });
    else refuse(message);
    // The buttons that had the focus are replaced by those of a turn in progress.
    if (ok && ended) document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [extend, ended, tell, refuse]);

  const newTurn = useCallback(() => {
    if (waitingCount(board) > 0) open({ tipo: 'nuevo_turno' });
    else onLeave();
  }, [board, open, onLeave]);

  const dismiss = useCallback(
    (notice: string) => {
      if (notice === RECONNECTED) return session.settle();
      memory.add(notice);
      setDismissed(memory.read());
    },
    [memory, session],
  );

  const send = useCallback(
    (command: ClockCommand) =>
      clock.run(async () => onBoard(await api.controlClock(turnId, command))),
    [api, turnId, clock.run, onBoard],
  );

  // ---- Which boxes were assigned since Boxes was last open on this screen
  const held = useMemo(
    () => (still ? heldChanges(shown, board) : { cola: 0, triage: 0, boxes: 0 }),
    [still, shown, board],
  );
  const boxKeys = pending.con_box.personas.flatMap((code) => {
    const row = board.cola.find(({ paciente_id }) => paciente_id === code);
    const box = row && boxOf(row);
    return box ? `${code}:${box}` : [];
  });
  const latestKeys = useRef(boxKeys);
  latestKeys.current = boxKeys;
  const [knownBoxes, setKnownBoxes] = useState<ReadonlySet<string>>(() => new Set(boxKeys));
  useEffect(() => {
    if (view !== 'boxes') return;
    return () => setKnownBoxes(new Set(latestKeys.current));
  }, [view]);

  // ---- The page
  useEffect(loadMore, []);
  const shownView = useRef<View>(view);
  const owesFocus = useRef(false);
  useEffect(() => {
    document.title = `${VIEW_NAME[view]} · Urgencia`;
    if (shownView.current === view) return;
    shownView.current = view;
    setRefusal(null);
    window.scrollTo(0, 0);
    owesFocus.current = true;
  }, [view]);
  const moreLoaded = useMoreLoaded();
  // Right after opening, the view may still be on its way: its title takes the focus when it comes.
  useEffect(() => {
    const title = document.getElementById(TITLE_ID);
    if (!owesFocus.current || !title) return;
    owesFocus.current = false;
    title.focus({ preventScroll: true });
  }, [view, moreLoaded]);

  const hasDemo = board.turno.datos !== 'en_vivo' && demoOpen;
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.view = view;
    if (hasDemo && isWorkView(view)) dataset.demo = 'open';
    else delete dataset.demo;
    return () => {
      delete dataset.view;
      delete dataset.demo;
    };
  }, [view, hasDemo]);

  const { onFocus, onBlur } = useKeptFocus(list, done);
  const turn: Turn = {
    api,
    board,
    pending,
    list,
    listPending,
    listProps,
    clock: {
      speed,
      setSpeed,
      play: () => void send({ accion: 'reproducir', velocidad: speed }),
      send,
      busy: clock.busy,
      error: clock.error,
    },
    held: view === 'triage' || view === 'boxes' ? held[view] : held.cola,
    notices,
    health,
    heard,
    seen,
    dismissed,
    volvio,
    ended,
    view,
    done,
    moveNow,
    leaveNow,
    undo,
    stale: health === 'sin_datos',
    receipt,
    refusal,
    refused,
    isNewBox: (key) => !knownBoxes.has(key),
    open,
    close,
    tell,
    refuse,
    knows: session.knows,
    dismiss,
    go,
    requestBox: (patient) => void requestBox(patient),
    callPerson: (patient) => void callPerson(patient),
    extend,
    extendHere,
    newTurn,
    onBoard,
    sync,
    showChanges: () => show(board),
    theme,
    setTheme,
    demoOpen,
    setDemoOpen,
    retry: session.retry,
  };

  if (view === 'personal') {
    return (
      <TurnProvider value={turn}>
        <StaffScreen />
      </TurnProvider>
    );
  }
  return (
    <TurnProvider value={turn}>
      <a className="skip-link" href={`#${TITLE_ID}`}>
        {view === 'cola' ? T.UI3.queue : T.UI3.other}
      </a>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only remembers where the focus was */}
      <div className="shell" onFocus={onFocus} onBlur={onBlur}>
        <Header current={view} />
        {view === 'triage' && <TriageView />}
        {view === 'boxes' && <BoxesView />}
        {view === 'historial' && <HistoryView section={section} />}
        {(view === 'cola' || view === 'espera') && <QueueView />}
        <div className="foot-slot">
          {hasDemo && <DemoBar />}
          <Tabs current={view} className="bottom" />
        </div>
      </div>
      {stack.map((request, index) => (
        <AnyDialog key={`${index}:${request.tipo}`} request={request} onLeave={onLeave} />
      ))}
    </TurnProvider>
  );
}
