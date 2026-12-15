import { vi } from 'vitest';

/** Node's native AbortSignal.timeout does not follow Vitest's virtual clock. */
export function useDqeTimeoutClock(): void {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds): AbortSignal => {
    const controller = new AbortController();
    setTimeout((): void => controller.abort(new DOMException('Timed out', 'TimeoutError')), milliseconds);
    return controller.signal;
  });
}
