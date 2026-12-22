import { createContext, useCallback, useContext, useRef, useState } from 'react';
import type {
  Board,
  CallView,
  CareRow,
  CategoryNumber,
  ClockCommand,
  ClockSpeed,
  DischargeType,
  LocalDateTime,
  QueueRow,
} from '../../src/contract.ts';
import type { ListProps } from './hooks.ts';
import { type Api, ApiError, errorText } from './lib/api.ts';
import type { Health, Heard } from './lib/health.ts';
import type { Pending, TurnNotice } from './lib/pending.ts';
import type { Theme } from './lib/preferences.ts';
import type { Done } from './lib/queue.ts';
import { ER1, RC8 } from './lib/texts.ts';
import type { HistorySection, View } from './lib/view.ts';

/** A fact with its hour, half filled depending on where the form is opened from. */
export interface FactDraft {
  paciente_id?: string;
  hecho?: 'llegada' | 'triage' | 'atencion' | DischargeType;
  hora?: LocalDateTime;
  categoria?: CategoryNumber;
  box?: string;
}

export type DialogRequest =
  | { tipo: 'persona'; paciente: string }
  | { tipo: 'pasar'; paciente: string }
  | { tipo: 'triage'; paciente: string }
  | { tipo: 'categoria'; paciente: string }
  | { tipo: 'corregir'; paciente: string }
  | { tipo: 'salida'; paciente: string }
  | { tipo: 'salida_anterior'; paciente: string; hora: LocalDateTime }
  | { tipo: 'anular_salida'; paciente: string; box: string; evento: string }
  | { tipo: 'anular_llegada'; paciente: string; evento: string }
  | { tipo: 'otra_persona'; paciente: string }
  | { tipo: 'hecho'; draft: FactDraft }
  | { tipo: 'codigo'; paciente: string }
  | { tipo: 'llamado'; paciente: string; visita: string; llamado: CallView }
  | { tipo: 'turno' }
  | { tipo: 'nuevo_turno' }
  | { tipo: 'mas' };

/** What the last action did. It lasts until the next one. */
export interface Receipt {
  text: string;
  /** For the narrow footer of the queue. */
  short?: string;
  /** The row already shows it: only for whoever listens. */
  quiet?: true;
  action?: { text: string; dialog: DialogRequest } | { text: string; run: () => void };
}

export interface Turn {
  api: Api;
  /** The last board received: header, strip, tabs. */
  board: Board;
  pending: Pending;
  /** What the lists show: still while somebody acts on them. */
  list: Board;
  listPending: Pending;
  listProps: ListProps;
  clock: ClockControl;
  /** Changes not shown yet in the list of the current view. */
  held: number;
  notices: readonly TurnNotice[];
  health: Health;
  heard: Heard;
  seen: ReadonlyMap<string, number | null>;
  dismissed: ReadonlySet<string>;
  volvio: boolean;
  ended: boolean;
  stale: boolean;
  receipt: Receipt | null;
  /** The refusal of an action made on a row. */
  refusal: string | null;
  /** People whose box was not requested because there were too many at once. */
  refused: ReadonlySet<string>;
  isNewBox: (key: string) => boolean;
  open: (dialog: DialogRequest) => void;
  /** Closes the dialog on top. `done`: it changed something, so the focus never goes to a button. */
  close: (done?: boolean) => void;
  tell: (receipt: Receipt | null) => void;
  refuse: (message: string | null) => void;
  knows: (keys: readonly string[]) => void;
  dismiss: (notice: string) => void;
  view: View;
  go: (view: View, section?: HistorySection) => void;
  requestBox: (patient: string) => void;
  callPerson: (patient: string) => void;
  /** One click: to the box the bed system gave, or out of it. Both can be undone for a while. */
  moveNow: (row: QueueRow, box: string) => void;
  leaveNow: (care: CareRow, type: DischargeType) => void;
  undo: (done: Done) => void;
  /** Who just moved, still in their place. */
  done: readonly Done[];
  extend: () => Promise<Extension>;
  /** From a button without a place of its own for the answer. */
  extendHere: () => Promise<void>;
  newTurn: () => void;
  onBoard: (board: Board) => void;
  /** Asks for the board and shows it at once, also in the list. */
  sync: () => Promise<Board | null>;
  /** Shows in the list what was held. */
  showChanges: () => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  demoOpen: boolean;
  setDemoOpen: (open: boolean) => void;
  retry: () => void;
}

/** Play, pause and advance: the same from the bar, the empty queue and «Más». */
export interface ClockControl {
  /** Minutes per second chosen here; it is used when the turn plays. */
  speed: ClockSpeed;
  setSpeed: (speed: ClockSpeed) => void;
  play: () => void;
  send: (command: ClockCommand) => Promise<boolean>;
  busy: boolean;
  error: string | null;
}

export interface Extension {
  ok: boolean;
  message: string;
}

const TurnContext = createContext<Turn | null>(null);
export const TurnProvider = TurnContext.Provider;

export function useTurn(): Turn {
  const turn = useContext(TurnContext);
  if (!turn) throw new Error('This component needs a turn');
  return turn;
}

export type Outcome<T> =
  | { ok: true; value: T; board: Board | null }
  | { ok: false; message: string; code: ApiError['code'] | null };

/** Whether an order without an answer may have arrived. */
export function failureText(error: unknown, fact: string | null, patient: string): string {
  if (error instanceof ApiError && error.code === 'sin_conexion') {
    return navigator.onLine && fact !== null ? RC8(fact, patient) : ER1;
  }
  return errorText(error);
}

/**
 * An order to the service: it is not sent twice, and once it is done the board is asked for, so
 * what the person just did is on the screen before the dialog closes.
 */
export function useOrder() {
  const { sync } = useTurn();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const send = useCallback(
    async <T>(
      work: () => Promise<T>,
      fact: string | null,
      patient: string,
    ): Promise<Outcome<T> | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      try {
        const value = await work();
        return { ok: true, value, board: await sync() };
      } catch (error) {
        const code = error instanceof ApiError ? error.code : null;
        // The answer may have been lost, or the person may have changed: show how it is now.
        await sync();
        return { ok: false, message: failureText(error, fact, patient), code };
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [sync],
  );
  return { busy, send };
}
