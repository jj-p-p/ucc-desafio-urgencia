import type { ReactElement } from 'react';
import type { Board } from '../../src/contract.ts';
import { createApi } from '../../web/src/lib/api.ts';
import { healthOf, isEnded } from '../../web/src/lib/health.ts';
import { pendingOf, turnNoticesOf } from '../../web/src/lib/pending.ts';
import { noticeKeys } from '../../web/src/lib/session.ts';
import { type Turn, TurnProvider } from '../../web/src/turn.ts';
import { html } from './html.ts';
import { board } from './sample.ts';

const nothing = () => {};
const noAnswer = async () => null;

/** What the frame gives to a view, for the board of a test. Nothing it asks for happens. */
export function turnOf(shown: Board, part: Partial<Turn> = {}): Turn {
  const heard = { at: Date.now(), hourSince: Date.now() };
  const health = part.health ?? healthOf(shown, heard, Date.now());
  return {
    api: createApi(async () => Response.error()),
    board: shown,
    pending: pendingOf(shown),
    list: shown,
    listPending: pendingOf(shown),
    listProps: {
      onPointerMove: nothing,
      onPointerDown: nothing,
      onPointerLeave: nothing,
      onWheel: nothing,
      onTouchMove: nothing,
      onFocus: nothing,
      onBlur: nothing,
    },
    clock: {
      speed: 1,
      setSpeed: nothing,
      play: nothing,
      send: async () => true,
      busy: false,
      error: null,
    },
    held: 0,
    notices: turnNoticesOf(shown),
    health,
    heard,
    seen: new Map(noticeKeys(shown).map((key) => [key, null])),
    dismissed: new Set(),
    volvio: false,
    ended: isEnded(shown),
    view: 'cola',
    done: [],
    moveNow: nothing,
    leaveNow: nothing,
    undo: nothing,
    stale: health === 'sin_datos',
    receipt: null,
    refusal: null,
    refused: new Set(),
    isNewBox: () => false,
    open: nothing,
    close: nothing,
    tell: nothing,
    refuse: nothing,
    knows: nothing,
    dismiss: nothing,
    go: nothing,
    requestBox: nothing,
    callPerson: nothing,
    extend: async () => ({ ok: true, message: '' }),
    extendHere: async () => {},
    newTurn: nothing,
    onBoard: nothing,
    sync: noAnswer,
    showChanges: nothing,
    theme: 'sistema',
    setTheme: nothing,
    demoOpen: false,
    setDemoOpen: nothing,
    retry: nothing,
    ...part,
  };
}

export function inTurn(
  element: ReactElement,
  shown: Partial<Board> = {},
  part: Partial<Turn> = {},
): string {
  return html(<TurnProvider value={turnOf(board(shown), part)}>{element}</TurnProvider>);
}
