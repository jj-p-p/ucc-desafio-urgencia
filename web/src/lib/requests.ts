import type { AlertType, AssignmentView, Board, EpisodeView } from '../../../src/contract.ts';
import * as T from './texts-views.ts';

const sameBox = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase();

/** The visit a box was requested for: the last one that had started by then. */
export function visitOfRequest(
  { solicitada_en }: AssignmentView,
  visits: readonly EpisodeView[],
): EpisodeView | undefined {
  return visits.findLast(({ hora_llegada }) => hora_llegada <= solicitada_en) ?? visits.at(-1);
}

/** What became of a request, in a sentence. */
export function requestText(
  request: AssignmentView,
  visit: EpisodeView | undefined,
  ended: boolean,
): string {
  const { paciente_id: patient, box } = request;
  const went = visit?.box ?? null;
  const waiting = visit?.etapa === 'en_cola';
  switch (request.estado) {
    case 'solicitando':
    case 'pendiente_de_box':
      if (ended) return T.TE9_PANEL(patient);
      return request.pendiente_desde ? T.SB.pending(patient) : T.SB.asking(patient);
    case 'asignado': {
      const text = T.SB.assigned(patient, box ?? '');
      return waiting ? `${text} ${T.SB.stillToMove}` : text;
    }
    case 'requiere_revision':
      return ended ? T.TE9_PANEL(patient) : T.SB.refused(patient);
    case 'reemplazada':
      return T.SB.replaced(patient, went ?? 'otro box');
    case 'box_sin_uso':
      return went ? T.SB.unused(patient, box ?? '', went) : T.SB.unusedNobody(patient, box ?? '');
    case 'cerrada':
      if (!box) return T.SB.none(patient);
      if (waiting) return T.SB.reviewedWaiting(patient, box);
      if (sameBox(box, went)) return T.SB.used(patient, box);
      return went ? T.SB.reviewed(patient, went, box) : T.SB.none(patient);
  }
}

/** The service says it better while it is a notice: it knows who appears there now. */
export function noticeText(board: Board, request: AssignmentView): string | null {
  const types: readonly AlertType[] = ['pendiente_de_box', 'requiere_revision', 'box_sin_uso'];
  const { estado, pendiente_desde, paciente_id, box } = request;
  const type = pendiente_desde
    ? 'pendiente_de_box'
    : types.find((candidate) => candidate === estado);
  const notice = board.alertas.find(
    (alert) =>
      alert.vigente &&
      alert.tipo === type &&
      alert.paciente_id === paciente_id &&
      (type !== 'box_sin_uso' || box === null || alert.mensaje.includes(box)),
  );
  return notice?.mensaje ?? null;
}
