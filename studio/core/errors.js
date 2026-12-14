'use strict';

class StudioError extends Error {
  /**
   * @param {string} code stable machine-readable code, e.g. PROJECT_INVALID
   * @param {string} message human readable explanation
   * @param {{hint?:string, retryable?:boolean, cause?:unknown, details?:unknown}} [options]
   */
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'StudioError';
    this.code = code;
    this.hint = options.hint;
    this.retryable = Boolean(options.retryable);
    this.details = options.details;
  }
  toJSON() {
    return { code: this.code, message: this.message, hint: this.hint, retryable: this.retryable, details: this.details };
  }
}

const fail = (code, message, options) => { throw new StudioError(code, message, options); };

function toStudioError(error, code = 'UNEXPECTED') {
  if (error instanceof StudioError) return error;
  return new StudioError(code, error?.message || String(error), { cause: error });
}

module.exports = { StudioError, fail, toStudioError };
