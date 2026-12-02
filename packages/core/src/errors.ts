// Errors of demo parsing. `code` is stable and can be translated by the UI.

export type DemoErrorCode = 'data' | 'format' | 'unsupported' | 'aborted';

export class DemoError extends Error {
  readonly code: DemoErrorCode;
  constructor(message: string, code: DemoErrorCode = 'data') {
    super(message);
    this.name = 'DemoError';
    this.code = code;
  }
}
