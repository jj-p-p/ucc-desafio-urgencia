import type { EventWindow, Minute, Rules } from './types.ts';

/**
 * Reglas del enunciado. Los objetivos coinciden con `tiempos_objetivo.json` y una prueba los
 * compara. No son norma técnica ni indicación clínica.
 */
export const RULES: Rules = {
  targets: { 1: 0, 2: 10, 3: 60, 4: 120, 5: 240 },
  escalationFactor: 2,
  escalatingCategories: [3, 4, 5],
  saturation: { category: 3, threshold: 5, cooldown: 60 },
};

/** Lo que dura un turno si nadie lo extiende. */
export const TURN_MINUTES = 1_440;
export const EXTENSION_MINUTES = 720;

/**
 * Minutos en un box desde los que se pregunta si la persona ya salió, y desde los que se avisa. No
 * es una regla clínica: en la jornada de ejemplo, ninguna atención con salida pasa de 90.
 */
export const EXIT_UNCONFIRMED_AFTER = 90;
export const EXIT_OVERDUE_AFTER = 180;

/** Un turno acepta eventos desde un día antes de su inicio, por quienes ya estaban esperando. */
export function eventWindow(startsAt: Minute): EventWindow {
  return { from: startsAt - 1_440, to: startsAt + TURN_MINUTES };
}
