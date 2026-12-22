import type { Board, QueueRow, UnresolvedRow } from '../../../src/contract.ts';
import { ageLabel, clockTime } from './format.ts';
import { type Health, runsAlone } from './health.ts';
import { type Pending, type TurnNotice, waitingCount } from './pending.ts';
import * as T from './texts.ts';

/** How long a new notice stays coloured: a decision of the screen, not a clinical rule. */
export const FRESH_MS = 60_000;

export type StripTone = 'danger' | 'warning';

/** One fact of the people cell. It opens the person it names. */
export interface StripPiece {
  key: string;
  text: T.Emphasis;
  tone?: StripTone;
  icon?: 'alert' | 'bed' | 'clock' | 'pause' | 'offline';
  patient?: string;
  /** Things that happened while nobody looked are registered, or dismissed, from here. */
  settle?: string;
}

export interface StripStep {
  pieces: StripPiece[];
  /** Notices left for «Avisos». */
  hidden: number;
}

export interface StripModel {
  /** From the full text to the shortest: the first one that fits is shown. */
  steps: StripStep[];
  /** Two lines, always. */
  phone: { lines: StripPiece[][]; hidden: number };
  /** Only how many: for a wall, where whatever does not fit cannot be reached. */
  counters: StripPiece[];
  /** Something new was left out of the cell. */
  hiddenTone: boolean;
}

export interface StripInput {
  board: Board;
  pending: Pending;
  notices: readonly TurnNotice[];
  health: Health;
  heardAt: number;
  now: number;
  /** When this screen first saw each notice, or null if it was there when it opened. */
  seen: ReadonlyMap<string, number | null>;
  volvio: boolean;
  dismissed: ReadonlySet<string>;
}

export const JUMP = 'salto';
export const RECONNECTED = 'conexion';
export const QUIET = 'nada';

const byCode = <Row extends { paciente_id: string }>(rows: readonly Row[], code: string) =>
  rows.find((row) => row.paciente_id === code);

const plain = (strong: string): T.Emphasis => ({ strong: '', rest: strong });

export function unclearText(row: UnresolvedRow, queue: readonly QueueRow[], more: number) {
  const category = row.categoria ?? 0;
  if (row.causa === 'evento_no_registrado') return T.FR6_UNREGISTERED(row.paciente_id, category);
  const waiting = byCode(queue, row.paciente_id);
  if (row.causa === 'triage_mas_urgente' && row.origen === 'tablero' && waiting) {
    return T.FR6_WORSE(row.paciente_id, waiting.categoria_triage, category);
  }
  return T.FR6(row.paciente_id, category, more);
}

export function stripModel(input: StripInput): StripModel {
  const { board, pending, notices, health, now, seen, dismissed } = input;
  const { cola, por_aclarar } = board;
  const isFresh = (key: string) => {
    const at = seen.get(key);
    return typeof at === 'number' && now - at < FRESH_MS;
  };
  const anyFresh = (group: { avisos: { clave: string }[] }) =>
    group.avisos.some(({ clave }) => isFresh(clave));
  const ended = health === 'terminado';

  // ------------------------------------------------------ the three groups that are always named
  const [firstC1] = pending.c1_esperando.personas;
  const c1 = firstC1 ? byCode(cola, firstC1) : undefined;
  const c1More = pending.c1_esperando.personas.length - 1;
  const unclearCount = pending.por_aclarar_urgente.personas.length;
  const unclear = por_aclarar.find(
    ({ paciente_id }) => paciente_id === pending.por_aclarar_urgente.personas[0],
  );
  const overCount = pending.c2_excedida.personas.length;
  const worst = pending.c2_excedida.personas
    .flatMap((code) => byCode(cola, code) ?? [])
    .toSorted((a, b) => b.excedido_min - a.excedido_min)[0];
  const newC2 = [
    ...new Set(
      pending.c2_excedida.avisos.flatMap((notice) =>
        isFresh(notice.clave) ? notice.paciente_id : [],
      ),
    ),
  ];
  const single = newC2.length === 1 ? byCode(cola, newC2[0] ?? '') : undefined;
  const crossed = single
    ? single.objetivo_min * (single.espera_min > 2 * single.objetivo_min ? 2 : 1)
    : 0;

  const c1Piece = (short: boolean): StripPiece[] =>
    c1
      ? [
          {
            key: 'c1',
            tone: 'danger',
            icon: 'alert',
            patient: c1.paciente_id,
            text: short
              ? { strong: T.FR5_SHORT(c1.paciente_id, c1More), rest: '' }
              : T.FR5(c1.paciente_id, c1.espera_min, c1More),
          },
        ]
      : [];
  const unclearPiece = (short: boolean): StripPiece[] =>
    unclear
      ? [
          {
            key: 'aclarar',
            tone: 'danger',
            icon: 'alert',
            ...(!short && { patient: unclear.paciente_id }),
            text: short
              ? { strong: T.FR6_SHORT(unclearCount), rest: '' }
              : unclearText(unclear, cola, unclearCount - 1),
          },
        ]
      : [];
  const newC2Piece = (short: boolean): StripPiece[] =>
    single
      ? [
          {
            key: 'c2-nueva',
            tone: 'danger',
            icon: 'clock',
            patient: single.paciente_id,
            text: short
              ? { strong: T.FR8_SHORT(single.paciente_id, crossed), rest: '' }
              : T.FR8(single.paciente_id, crossed),
          },
        ]
      : [];
  const overPiece = (named: boolean): StripPiece[] =>
    worst
      ? [
          {
            key: 'c2',
            icon: 'clock',
            ...(newC2.length > 1 && { tone: 'danger' as const }),
            ...(named && !single && { patient: worst.paciente_id }),
            text: plain(
              T.FR7(overCount) +
                (named && !single ? T.FR7_WORST(worst.paciente_id, worst.excedido_min) : ''),
            ),
          },
        ]
      : [];
  const overShort: StripPiece[] = worst
    ? [
        {
          key: 'c2',
          icon: 'clock',
          ...(newC2.length > 1 && { tone: 'danger' as const }),
          text: plain(T.FR7_SHORT(overCount, worst.excedido_min)),
        },
      ]
    : [];
  const urgent = c1 !== undefined || unclear !== undefined || worst !== undefined;

  // ------------------------------------------------------ what may go to «+N»
  const { boxes } = pending.paso_por_registrar;
  const lesser: Array<{ piece: StripPiece; fresh: boolean }> = [];
  if (boxes[0]) {
    const fresh = anyFresh(pending.paso_por_registrar);
    const text = plain(T.FR14(boxes[0], boxes.length - 1));
    lesser.push({
      fresh,
      piece: { key: 'paso', text, icon: 'alert', ...(fresh && { tone: 'warning' }) },
    });
  }
  const [refused] = pending.por_revisar.personas;
  if (refused) {
    const fresh = anyFresh(pending.por_revisar);
    const text = T.FR9(refused, pending.por_revisar.personas.length - 1);
    lesser.push({
      fresh,
      piece: { key: 'revisar', text, patient: refused, ...(fresh && { tone: 'warning' }) },
    });
  }
  const [waiting] = pending.pendiente_de_box.personas;
  if (waiting && board.sistema_camas.estado !== 'caido' && !ended) {
    const fresh = anyFresh(pending.pendiente_de_box);
    const text = T.FR10(waiting, pending.pendiente_de_box.personas.length - 1);
    lesser.push({
      fresh,
      piece: { key: 'pendiente', text, patient: waiting, ...(fresh && { tone: 'warning' }) },
    });
  }

  // ------------------------------------------------------ the turn itself
  const jump = notices.find((notice) => notice.tipo === 'salto');
  const jumpShown = jump !== undefined && !dismissed.has(jump.clave);
  const others = notices.filter(({ tipo }) => tipo !== 'salto');
  const freshNotice = others.some(({ clave }) => clave !== null);
  const ask: StripPiece[] = jumpShown
    ? [
        {
          key: JUMP,
          tone: 'warning',
          text: plain(T.FR16(jump.desde, jump.hasta)),
          settle: jump.clave,
        },
      ]
    : input.volvio
      ? [{ key: RECONNECTED, tone: 'warning', text: plain(T.FR13), settle: RECONNECTED }]
      : [];
  const askShort = ask.map((piece) => ({
    ...piece,
    text: plain(jumpShown ? T.FR16_SHORT(jump.hasta) : T.FR13_SHORT),
  }));

  const full = board.turno.registros.estado === 'lleno';
  const counters: StripPiece[] = [
    c1 && {
      key: 'c1',
      tone: 'danger' as const,
      text: { strong: T.COUNTERS.c1(c1More + 1), rest: '' },
    },
    unclear && {
      key: 'aclarar',
      tone: 'danger' as const,
      text: { strong: T.COUNTERS.unclear(unclearCount), rest: '' },
    },
    worst && { key: 'c2', text: plain(T.COUNTERS.c2(overCount)) },
  ].filter((piece) => piece !== undefined);
  const status = statusOf(input, c1 !== undefined || unclear !== undefined, full);
  if (status) {
    const hidden = lesser.length + others.length + (jumpShown || input.volvio ? 1 : 0);
    // Without anybody urgent, the ended turn says how many people it leaves behind.
    const endedAlone = ended && !c1 && !unclear;
    const rest = endedAlone ? [] : counters;
    const left = waitingCount(board);
    const second: StripPiece[] =
      endedAlone && left > 0
        ? [{ key: 'quedan', text: plain(T.FR1_LEFT(left)), tone: 'warning' }]
        : counters;
    return {
      steps: [
        { pieces: [status.long, ...rest], hidden },
        { pieces: [status.short, ...rest], hidden },
      ],
      phone: { lines: second.length > 0 ? [[status.short], second] : [[status.short]], hidden },
      counters,
      hiddenTone: lesser.some(({ fresh }) => fresh) || jumpShown || freshNotice,
    };
  }

  const always = (named: boolean, shortUnclear: boolean) => [
    ...c1Piece(false),
    ...unclearPiece(shortUnclear),
    ...newC2Piece(false),
    ...overPiece(named),
  ];
  const asked = urgent ? [] : ask;
  const kept = urgent && ask.length > 0 ? 1 : 0;
  const pieces = lesser.map(({ piece }) => piece);
  const step = (list: StripPiece[], out: number): StripStep => ({
    pieces: list.length > 0 ? list : [quiet(board)],
    hidden: out + kept + others.length,
  });
  // Alone, the first of the rest stays: a number next to «Sin avisos urgentes» would deny it.
  const first = urgent || ask.length > 0 ? [] : pieces.slice(0, 1);
  const phoneFirst = [...c1Piece(true), ...unclearPiece(true)];
  const phoneSecond = single ? newC2Piece(true) : overShort;
  const phoneAsk = urgent ? [] : askShort;
  const phoneLines = [phoneFirst, phoneSecond, phoneAsk].filter((line) => line.length > 0);
  // Nothing urgent: the first of the rest takes the two lines instead of leaving them blank.
  const shownLesser = phoneLines.length === 0 ? pieces.slice(0, 1) : [];
  if (phoneLines.length === 0) {
    phoneLines.push(shownLesser.length > 0 ? shownLesser : [quiet(board)]);
  }
  return {
    steps: [
      step([...always(true, false), ...asked, ...pieces], 0),
      step([...always(false, false), ...asked, ...pieces], 0),
      step([...always(false, true), ...asked, ...pieces], 0),
      step([...always(false, true), ...asked, ...first], pieces.length - first.length),
      step(
        [
          ...c1Piece(true),
          ...unclearPiece(true),
          ...newC2Piece(true),
          ...overShort,
          ...(urgent ? [] : askShort),
          ...first,
        ],
        pieces.length - first.length,
      ),
    ],
    phone: {
      lines: phoneLines,
      hidden: pieces.length - shownLesser.length + kept + others.length,
    },
    counters,
    hiddenTone: lesser.some(({ fresh }) => fresh) || (kept > 0 && jumpShown) || freshNotice,
  };
}

/** Only when nobody is waiting on anything urgent, and new people can still be registered. */
function quiet({ turno }: Board): StripPiece {
  if (turno.registros.estado === 'sin_llegadas') {
    return { key: 'tope', tone: 'warning', icon: 'alert', text: plain(T.TE27) };
  }
  return { key: QUIET, text: plain(T.FR12) };
}

interface Status {
  long: StripPiece;
  short: StripPiece;
}

function statusOf(input: StripInput, urgent: boolean, full: boolean): Status | null {
  const { board, health, heardAt, now } = input;
  const hour = clockTime(board.reloj.hora);
  const piece = (
    text: T.Emphasis,
    short: string,
    part: Pick<StripPiece, 'tone' | 'icon'>,
  ): Status => ({
    long: { key: 'estado', text, ...part },
    short: { key: 'estado', text: { strong: short, rest: '' }, ...part },
  });
  switch (health) {
    case 'sin_datos': {
      const age = ageLabel(now - heardAt);
      return piece(T.FR4(age), T.FR4_SHORT(age), { tone: 'warning', icon: 'offline' });
    }
    case 'terminado':
      return urgent
        ? piece({ strong: T.FR1_WITH_C1(hour), rest: '' }, T.FR1_WITH_C1(hour), {
            tone: 'warning',
            icon: 'alert',
          })
        : piece(T.FR1(hour, waitingCount(board)), T.FR1_SHORT, { tone: 'warning', icon: 'alert' });
    case 'fin_de_jornada':
      return piece(T.FR2(hour, board.cola.length), T.FR2_SHORT(hour), { icon: 'pause' });
    case 'en_pausa':
      return piece(T.FR3(hour), T.FR3_SHORT, {
        icon: 'pause',
        ...(runsAlone(board) && { tone: 'warning' }),
      });
    case 'no_avanza':
      return piece(T.FR15(hour), T.FR15_SHORT(hour), { tone: 'warning', icon: 'alert' });
    case 'al_dia':
      return full
        ? piece({ strong: T.TE28, rest: '' }, T.TE28, { tone: 'warning', icon: 'alert' })
        : null;
  }
}

// ---------------------------------------------------------------- Bed system

export interface BedsModel {
  tone?: StripTone;
  icon: boolean;
  /** On a desktop; on a phone, `short`. */
  lines: T.Emphasis[];
  short: T.Emphasis;
  /** The notice that the system is back can be dismissed. */
  settle?: string;
}

const strong = (text: string): T.Emphasis => ({ strong: text, rest: '' });

export function bedsModel({ board, pending, health, dismissed }: StripInput): BedsModel {
  const { sistema_camas: beds, cola } = board;
  const waiting = pending.pendiente_de_box.personas.length;
  if (health === 'terminado') {
    if (waiting === 0) return { icon: false, lines: [plain(T.TE13)], short: plain(T.TE13) };
    const line = plain(T.TE13_PENDING(waiting));
    return { icon: false, lines: [plain(T.TE13), line], short: line };
  }
  const byHand = plain(waiting > 0 ? T.PENDING_BY_HAND(waiting) : T.CA2_BY_HAND);
  const last = beds.ultimo_box_a_las && plain(T.CA1(clockTime(beds.ultimo_box_a_las)));
  if (beds.estado === 'caido') {
    return {
      tone: 'danger',
      icon: true,
      lines: [strong(T.CA2), byHand],
      short: T.CA2_SHORT(waiting),
    };
  }
  if (beds.estado === 'con_fallas') {
    return {
      icon: true,
      lines: [strong(T.CA3), waiting > 0 || !last ? byHand : last],
      short: plain(waiting > 0 ? T.CA3_SHORT(waiting) : T.CA3),
    };
  }
  const back = beds.desde && `camas:${beds.desde}`;
  if (beds.desde && back && !dismissed.has(back)) {
    const lines = T.CA8(
      clockTime(beds.desde),
      pending.con_box.personas.length,
      pending.con_box_ocupado.personas.length,
    ).map(plain);
    return { icon: false, lines, short: lines[0] ?? plain(''), settle: back };
  }
  if (last) return { icon: false, lines: [last], short: last };
  const asked = cola.some(({ asignacion }) => asignacion !== null);
  const text = plain(asked ? T.CA9 : T.CA4);
  return { icon: false, lines: [text], short: text };
}

/** The pieces that cannot wait, in order. What the views already say in their place is left out. */
export function urgentPieces(input: StripInput): StripPiece[] {
  const { health, board } = input;
  const people = stripModel({ ...input, health: 'al_dia', volvio: false }).steps.at(-1);
  const pieces = (people?.pieces ?? []).filter(({ tone, settle }) => tone && !settle);
  if (board.sistema_camas.estado === 'caido' && health !== 'terminado') {
    pieces.push({ key: 'camas', tone: 'danger', icon: 'bed', text: plain(T.BEDS_DOWN_SHORT) });
  }
  if (health !== 'sin_datos' && health !== 'no_avanza') return pieces;
  const status = statusOf(input, false, false);
  return status ? [status.short, ...pieces] : pieces;
}
