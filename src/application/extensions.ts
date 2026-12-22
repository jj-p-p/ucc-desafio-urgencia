import { engine } from '../domain/engine.ts';
import { parser } from '../domain/parse.ts';
import { EXTENSION_MINUTES, eventWindow } from '../domain/rules.ts';
import type { Minute } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { LIMITS } from './limits.ts';
import { isLive } from './live-turn.ts';
import { fieldsOf, invalid, readTime } from './requests.ts';
import type { TurnSession } from './turn-session.ts';
import { endOf, type TurnState } from './turn-state.ts';
import {
  extendedText,
  extensionFailedText,
  STALE_END_TEXT,
  selfExtendingText,
  tooManyExtensionsText,
} from './turn-texts.ts';

/** Mueve el fin y nada más: la hora, la cola y los avisos siguen igual. */
export function extendTurn(draft: TurnDraft, to: Minute): void {
  draft.addOrder({ type: 'extension', to });
  draft.update({ projection: engine.extendTo(draft.state.projection, to) });
}

/** Doce horas más desde el fin que muestra la pantalla. Falso si otra ya lo extendió desde ahí. */
export function extendByHand(turn: TurnSession, order: unknown): boolean {
  const to = extensionFrom(turn.state, readTime(fieldsOf(order).fin, 'fin'));
  if (to === null) return false;
  try {
    turn.commit((draft) => {
      extendTurn(draft, to);
      draft.log({ type: 'reloj', detail: extendedText(to) });
    });
  } catch (cause) {
    throw new ApplicationError('error_interno', extensionFailedText(endOf(turn.state)), [], {
      cause,
    });
  }
  return true;
}

function extensionFrom(state: TurnState, seen: Minute): Minute | null {
  const end = endOf(state);
  if (isLive(state.turn)) throw new ApplicationError('estado_no_permite', selfExtendingText(end));
  if (seen !== end) {
    const firstEnd = eventWindow(state.turn.startsAt).to;
    const wasEnd = seen >= firstEnd && seen < end && (seen - firstEnd) % EXTENSION_MINUTES === 0;
    if (wasEnd) return null;
    throw new ApplicationError('solicitud_invalida', STALE_END_TEXT);
  }
  const times = state.orders.filter(({ order }) => order.type === 'extension').length;
  if (times >= LIMITS.maxExtensions) {
    throw new ApplicationError('limite_del_turno', tooManyExtensionsText(times, end));
  }
  const to = end + EXTENSION_MINUTES;
  // Al final del calendario habría horas que no se pueden escribir.
  if (!parser.parseTime(parser.formatTime(to)).ok) throw invalid('fin: fuera de rango');
  return to;
}
