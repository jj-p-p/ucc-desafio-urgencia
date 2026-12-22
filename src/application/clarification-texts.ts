import type { UnresolvedRow } from '../contract.ts';
import type { Episode, Minute } from '../domain/types.ts';
import { timeText, whereText } from './texts.ts';

export type ClearableCause = Extract<
  UnresolvedRow['causa'],
  'codigo_repetido' | 'salida_tras_anular' | 'evento_no_registrado'
>;

/** Para el historial: qué respondió quien lo revisó. */
export function clarifiedText(cause: ClearableCause, patientId: string): string {
  const cleared = `Se aclaró el aviso de ${patientId}`;
  switch (cause) {
    case 'codigo_repetido':
      return `${cleared}: es la misma persona o ya se registró con otro código.`;
    case 'salida_tras_anular':
      return `${cleared}: sigue esperando.`;
    case 'evento_no_registrado':
      return `${cleared} por un evento que no se registró.`;
  }
}

export function nobodyEnteredText(
  { box, patientId, at }: { box: string; patientId: string; at: Minute },
  now: Minute,
): string {
  return `Se aclaró que nadie pasó a ${box} a las ${timeText(at, now)}, tras anular el paso de ${patientId}.`;
}

export function changedNoticeText(patientId: string, visit: Episode | null, now: Minute): string {
  return `No se aclaró nada: el aviso de ${patientId} cambió. ${whereText(patientId, visit, now)} Revisa Por aclarar antes de seguir.`;
}
