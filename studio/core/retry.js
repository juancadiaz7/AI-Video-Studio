'use strict';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Bounded retries with exponential backoff. Only errors flagged as retryable
 * (or accepted by shouldRetry) are retried; validation errors fail at once.
 */
async function retry(fn, { attempts = 3, delayMs = 1000, factor = 2, shouldRetry = e => Boolean(e?.retryable), onRetry } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (error && typeof error === 'object') error.attempts = attempt;
      if (attempt >= attempts || !shouldRetry(error)) throw error;
      onRetry?.(error, attempt);
      await sleep(delayMs * factor ** (attempt - 1));
    }
  }
}

module.exports = { retry, sleep };
