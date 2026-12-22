import type { ErrorCode } from '../contract.ts';

/** Falla esperable que el cliente debe conocer. Cualquier otro error es interno. */
export class ApplicationError extends Error {
  readonly code: ErrorCode;
  readonly details: readonly string[];

  constructor(code: ErrorCode, message: string, details: readonly string[] = []) {
    super(message);
    this.name = 'ApplicationError';
    this.code = code;
    this.details = details;
  }
}
