import type { ErrorCode } from '../contract.ts';

/** Sirve para una lectura; a una orden se le antepone que no se guardó. */
export const CLOSING_TEXT = 'La aplicación se está cerrando. Intenta otra vez en unos minutos.';

export const TOO_MANY_SCREENS_TEXT =
  'Hay demasiadas pantallas conectadas y esta no pudo sumarse. Cierra las que no uses e intenta en unos minutos.';

/** Falla esperable que el cliente debe conocer. Cualquier otro error es interno; si aun así
 * hay algo útil que decir, va como `error_interno` con su causa. */
export class ApplicationError extends Error {
  readonly code: ErrorCode;
  readonly details: readonly string[];

  constructor(
    code: ErrorCode,
    message: string,
    details: readonly string[] = [],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ApplicationError';
    this.code = code;
    this.details = details;
  }
}
