import type { ErrorCode } from '../contract.ts';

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
