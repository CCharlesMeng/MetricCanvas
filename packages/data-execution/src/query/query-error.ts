import { isQueryErrorCode, type QueryError } from '@metriccanvas/page/internal';

const ABORT_SIGNAL_MESSAGE = /\bsignal is aborted\b/i;

function interruptionFromObject(cause: object): 'DQE_CANCELLED' | 'DQE_TIMEOUT' | undefined {
  if ('name' in cause) {
    if (cause.name === 'AbortError') {
      return 'DQE_CANCELLED';
    }
    if (cause.name === 'TimeoutError') {
      return 'DQE_TIMEOUT';
    }
  }
  if (
    'message' in cause &&
    typeof cause.message === 'string' &&
    ABORT_SIGNAL_MESSAGE.test(cause.message)
  ) {
    return 'DQE_CANCELLED';
  }
  return undefined;
}

/** Web APIs can reject with a DOMException from the integrating application's realm. */
export function requestInterruptionCode(
  cause: unknown,
  seen?: Set<object>,
): 'DQE_CANCELLED' | 'DQE_TIMEOUT' | undefined {
  if (typeof cause === 'string') {
    return ABORT_SIGNAL_MESSAGE.test(cause) ? 'DQE_CANCELLED' : undefined;
  }
  if (!cause || typeof cause !== 'object') {
    return undefined;
  }
  const direct = interruptionFromObject(cause);
  if (direct) {
    return direct;
  }
  if ('cause' in cause && cause.cause && typeof cause.cause === 'object') {
    const visited = seen ?? new Set<object>([cause]);
    if (visited.has(cause.cause)) {
      return undefined;
    }
    visited.add(cause.cause);
    return requestInterruptionCode(cause.cause, visited);
  }
  if ('cause' in cause && typeof cause.cause === 'string') {
    return requestInterruptionCode(cause.cause);
  }
  return undefined;
}

function hasStringMessage(cause: unknown): cause is { message: string } {
  if (!cause || typeof cause !== 'object') {
    return false;
  }
  return 'message' in cause && typeof cause.message === 'string';
}

function extractErrorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (hasStringMessage(cause)) {
    return cause.message;
  }
  return cause == null ? '' : String(cause);
}

/** Keep explicit gateway classifications ahead of native request interruption names. */
export function preservedQueryError(cause: unknown, fallbackMessage?: string): QueryError {
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  const rawMessage = extractErrorMessage(cause);
  let message = rawMessage;
  if (!rawMessage.trim()) {
    message = fallbackMessage ?? (cause instanceof Error ? cause.message : String(cause));
  }
  return {
    code: isQueryErrorCode(code) ? code : (requestInterruptionCode(cause) ?? 'UNKNOWN'),
    message,
  };
}
