// Keep retry classification separate from Electron-bound client code so the
// default Node test runner can import it directly.
function getRelayErrorMessage(error: any): string | null {
  const payload = error?.response?.data;
  if (!payload || typeof payload !== 'object') return null;

  const base = typeof payload.error === 'string' ? payload.error.trim() : '';
  const details =
    typeof payload.details === 'string'
      ? payload.details.trim()
      : typeof payload.message === 'string'
        ? payload.message.trim()
        : '';

  if (base && details) return `${base}: ${details}`;
  return base || details || null;
}

const RETRYABLE_DUB_DIRECT_STATUSES = new Set([
  408, 409, 425, 429, 500, 502, 503, 504, 522, 524,
]);
const RETRYABLE_DUB_DIRECT_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_NETWORK',
  'ETIMEDOUT',
]);
const RETRYABLE_DUB_DIRECT_MESSAGE_PATTERN =
  /(request cancelled|timeout|timed out|temporarily unavailable|connection reset|fetch failed|gateway|rate limit|socket hang up)/i;

function getRelayStatus(error: any): number | null {
  const status = error?.response?.status ?? error?.status;
  return typeof status === 'number' ? status : null;
}

function isRetryableDubDirectError(error: any): boolean {
  const status = getRelayStatus(error);
  // 2xx/3xx, and 402 (out of credits): a retry cannot succeed.
  if (status != null && ((status >= 200 && status < 400) || status === 402)) {
    return false;
  }
  if (status != null && RETRYABLE_DUB_DIRECT_STATUSES.has(status)) {
    return true;
  }

  const code = String(error?.code ?? '').toUpperCase();
  if (code && RETRYABLE_DUB_DIRECT_CODES.has(code)) {
    return true;
  }

  const message = getRelayErrorMessage(error) || String(error?.message ?? '');
  if (RETRYABLE_DUB_DIRECT_MESSAGE_PATTERN.test(message)) {
    return true;
  }

  return Boolean(error?.request) && !error?.response;
}

function shouldRetryDubDirectRequest(args: {
  error: any;
  attempt: number;
  maxAttempts: number;
  hasIdempotencyKey: boolean;
}): boolean {
  const { error, attempt, maxAttempts, hasIdempotencyKey } = args;
  if (!hasIdempotencyKey) {
    return false;
  }
  if (attempt >= maxAttempts) {
    return false;
  }
  return isRetryableDubDirectError(error);
}

export {
  getRelayErrorMessage,
  getRelayStatus,
  isRetryableDubDirectError,
  shouldRetryDubDirectRequest,
};

const DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_STATUSES = new Set([
  408, 425, 429, 500, 502, 503, 504, 522, 524,
]);
const DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_NETWORK',
  'ETIMEDOUT',
]);
const DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_MESSAGE_PATTERN =
  /(timeout|timed out|temporarily unavailable|connection reset|fetch failed|gateway|rate limit|socket hang up|network)/i;

export function shouldDetachDurableTranscriptionForTransientError(
  error: any
): boolean {
  const status = getRelayStatus(error);
  if (status != null) {
    return DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_STATUSES.has(status);
  }

  const code = String(error?.code ?? '').toUpperCase();
  if (code && DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_CODES.has(code)) {
    return true;
  }

  const message = getRelayErrorMessage(error) || String(error?.message ?? '');
  if (
    DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_MESSAGE_PATTERN.test(message)
  ) {
    return true;
  }

  return Boolean(error?.request) && !error?.response;
}

const STATUS_RETRY_DELAYS_MS = [1_000, 2_000];

/** Retry only the read of an existing job. A failed GET says nothing about
 * whether the upload or paid processing succeeded. The caller keeps the job
 * available for reconnection when the status service stays unreachable. */
export async function readTranscriptionStatusWithRetry<
  T extends { status: number; headers?: { [key: string]: unknown } },
>({
  read,
  wait,
  signal,
}: {
  read: () => Promise<T>;
  wait: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let delay = STATUS_RETRY_DELAYS_MS[attempt];
    let response: T;
    try {
      response = await read();
    } catch (error: any) {
      if (
        signal?.aborted ||
        error?.name === 'AbortError' ||
        error?.code === 'ERR_CANCELED' ||
        delay === undefined ||
        !shouldDetachDurableTranscriptionForTransientError(error)
      ) {
        throw error;
      }
      await wait(delay, signal);
      continue;
    }

    // Axios resolves non-2xx responses here. Preserve the HTTP status even
    // when a proxy supplies its own body or no message at all.
    if (
      !DURABLE_TRANSCRIPTION_TRANSIENT_DETACHABLE_STATUSES.has(response.status)
    ) {
      return response;
    }
    const header = String(response.headers?.['retry-after'] ?? '').trim();
    const retryAfter = /^\d+$/.test(header)
      ? Number(header) * 1_000
      : Date.parse(header) - Date.now();
    if (delay === undefined || retryAfter > 30_000) {
      throw Object.assign(new Error('Transcription status unavailable'), {
        status: response.status,
      });
    }
    if (retryAfter > delay) delay = retryAfter;
    await wait(delay, signal);
  }
}
