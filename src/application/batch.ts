import type { BatchReceipt } from '../contract.ts';
import { parser } from '../domain/parse.ts';
import type { ClinicalEvent, Parsed } from '../domain/types.ts';
import type { TurnDraft } from './draft.ts';
import { ApplicationError } from './errors.ts';
import { refuseExternal } from './external-events.ts';
import { receiveEvent } from './intake.ts';
import { LIMITS } from './limits.ts';
import { refuseWithoutRoom } from './room.ts';
import type { TurnSession } from './turn-session.ts';

interface Line {
  /** Número en el texto recibido, desde 1 y contando las líneas en blanco. */
  readonly number: number;
  readonly text: string;
}

export interface BatchOptions {
  /** Milisegundos del proceso. */
  readonly now: () => number;
  /** Atiende a los demás entre dos grupos. Devuelve por qué no se puede seguir, o null. */
  readonly yieldControl: () => Promise<string | null>;
}

const COUNTER = {
  aceptado: 'aceptados',
  duplicado: 'duplicados',
  rechazado: 'rechazados',
} as const;

/** Recibe un lote por grupos, cada uno en su transacción. */
export async function receiveLines(
  turn: TurnSession,
  text: string,
  { now, yieldControl }: BatchOptions,
): Promise<BatchReceipt> {
  const lines = splitLines(text);
  if (lines.length > LIMITS.maxBatchLines) {
    throw new ApplicationError(
      'cuerpo_demasiado_grande',
      `No se cargó el archivo: tiene ${lines.length} líneas y el máximo es ${LIMITS.maxBatchLines}. Divídelo en partes.`,
    );
  }
  const batch: BatchReceipt = {
    recibidos: lines.length,
    aceptados: 0,
    duplicados: 0,
    rechazados: 0,
    invalidos: [],
    resultados: [],
    sin_procesar: null,
  };
  let position = 0;
  while (position < lines.length) {
    const group = lines.slice(position, position + LIMITS.batchGroupLines);
    const { done, noRoom } = turn.commit((draft) => receiveGroup(draft, group, batch, now));
    position += done;
    const next = lines[position];
    if (!next) break;
    const obstacle = noRoom ?? (await yieldControl());
    if (obstacle !== null) {
      batch.sin_procesar = {
        desde_linea: next.number,
        cantidad: lines.length - position,
        mensaje: obstacle,
      };
      break;
    }
  }
  return batch;
}

/** Cuántas líneas quedaron resueltas: todas, salvo que se acabe el tiempo o una no quepa. */
function receiveGroup(
  draft: TurnDraft,
  lines: readonly Line[],
  batch: BatchReceipt,
  now: () => number,
): { readonly done: number; readonly noRoom: string | null } {
  const startedAt = now();
  let done = 0;
  for (const { number, text } of lines) {
    const event = parseLine(text);
    const problem = event.ok ? refuseExternal(draft, event.value) : event.issues.join('; ');
    if (!event.ok || problem !== null) {
      batch.invalidos.push({ linea: number, mensaje: problem ?? '' });
    } else {
      const noRoom = refuseWithoutRoom(draft, event.value);
      if (noRoom !== null) return { done, noRoom };
      const receipt = receiveEvent(draft, event.value);
      batch[COUNTER[receipt.resultado]] += 1;
      batch.resultados.push(receipt);
    }
    done += 1;
    if (now() - startedAt >= LIMITS.batchGroupMs) break;
  }
  return { done, noRoom: null };
}

function splitLines(text: string): Line[] {
  return text
    .split('\n')
    .map((line, index) => ({ number: index + 1, text: line.trim() }))
    .filter((line) => line.text !== '');
}

function parseLine(text: string): Parsed<ClinicalEvent> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, issues: ['no es JSON válido'] };
  }
  return parser.parseEvent(value);
}
