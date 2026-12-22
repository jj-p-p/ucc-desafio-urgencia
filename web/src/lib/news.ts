import type { Board } from '../../../src/contract.ts';
import { pendingOf, turnNoticesOf } from './pending.ts';
import { unclearText } from './strip.ts';
import * as T from './texts.ts';

const SPOKEN = 4;

const say = ({ strong, rest }: T.Emphasis) => `${strong}${rest}.`;

/**
 * What a screen reader hears of a new board: each notice this screen had not seen, once, in the
 * order of the strip. Several at a time are a single announcement.
 */
export function spokenNews(board: Board, fresh: ReadonlySet<string>): string {
  if (fresh.size === 0) return '';
  const { cola, por_aclarar, reloj } = board;
  const pending = pendingOf(board);
  const lines: string[] = [];
  const news = (group: { avisos: { clave: string; paciente_id: string }[] }) => [
    ...new Set(
      group.avisos.flatMap(({ clave, paciente_id }) => (fresh.has(clave) ? paciente_id : [])),
    ),
  ];
  const rowOf = (code: string) => cola.find(({ paciente_id }) => paciente_id === code);

  for (const code of news(pending.c1_esperando)) {
    lines.push(say(T.FR5(code, rowOf(code)?.espera_min ?? 0, 0)));
  }
  for (const code of news(pending.por_aclarar_urgente)) {
    const row = por_aclarar.find(({ paciente_id }) => paciente_id === code);
    if (row) lines.push(say(unclearText(row, cola, 0)));
  }
  const over = news(pending.c2_excedida);
  const [only] = over.flatMap((code) => rowOf(code) ?? []);
  if (over.length === 1 && only) {
    const times = only.espera_min > 2 * only.objetivo_min ? 2 : 1;
    lines.push(say(T.FR8(only.paciente_id, only.objetivo_min * times)));
  } else if (over.length > 1) {
    lines.push(`${T.FR7(pending.c2_excedida.personas.length)}.`);
  }
  for (const notice of turnNoticesOf(board)) {
    if (notice.clave === null || !fresh.has(notice.clave)) continue;
    if (notice.tipo === 'salto') lines.push(T.FR16(notice.desde, notice.hasta));
    if (notice.tipo === 'termina_pronto') lines.push(T.TE18(notice.fin, reloj.hora));
    if (notice.tipo === 'sin_llegadas') lines.push(T.TE26);
    if (notice.tipo === 'lleno') lines.push(T.RZ15);
  }
  const { boxes, avisos } = pending.paso_por_registrar;
  boxes.forEach((box, index) => {
    if (fresh.has(avisos[index]?.clave ?? '')) lines.push(`${T.FR14(box, 0)}.`);
  });
  for (const code of news(pending.por_revisar)) lines.push(say(T.FR9(code, 0)));
  if (board.sistema_camas.estado === 'caido') {
    if (news(pending.pendiente_de_box).length > 0) lines.push(`${T.CA2}. ${T.CA2_BY_HAND}.`);
  } else {
    for (const code of news(pending.pendiente_de_box)) lines.push(say(T.FR10(code, 0)));
  }
  for (const code of news(pending.con_box)) {
    const box = rowOf(code)?.asignacion?.box;
    if (box) lines.push(`${T.SB.assigned(code, box)} ${T.SB.stillToMove}`);
  }
  const rest = lines.length - SPOKEN;
  if (rest > 0) return [...lines.slice(0, SPOKEN), `${T.FR11_NAME(rest)}.`].join(' ');
  return lines.join(' ');
}
