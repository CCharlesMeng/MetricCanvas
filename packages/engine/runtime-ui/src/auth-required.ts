import type {
  ColumnCandidatesPage,
  DataGatewayResult,
  DimensionValuesResult,
  FilterCandidatesResult,
  MetricDefinition,
} from '@metriccanvas/data-execution';
import { withAbortSignals } from '@metriccanvas/data-execution/runtime';
import type { RuntimeDataGateway } from '../../runtime/src';
import {
  observeQueryHttpError,
  inheritFinalizationCache,
  invalidateFinalizationCache,
  inheritMembershipCandidates,
} from '@metriccanvas/data-execution/runtime';

export interface AuthRequiredEvent {
  type: 'auth-required';
  status: 401 | 403 | 419;
}

/** Only structured HTTP failures qualify; query rejection/permission results do not. */
function authStatus(cause: unknown): AuthRequiredEvent['status'] | undefined {
  if (!cause || typeof cause !== 'object' || !('detail' in cause)) {
    return undefined;
  }
  const detail = cause.detail;
  if (!detail || typeof detail !== 'object' || !('status' in detail)) {
    return undefined;
  }
  return requiredStatus(detail.status);
}

function requiredStatus(status: unknown): AuthRequiredEvent['status'] | undefined {
  if (status === 401 || status === 403 || status === 419) {
    return status;
  }
  return undefined;
}

function cancelled(): Error {
  return Object.assign(new Error('页面请求已结束'), { code: 'DQE_CANCELLED' });
}

/** Reject immediately on cancellation even if an injected Adapter ignores its signal. */
async function abortable<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let release = (): void => {};
  try {
    return await new Promise<T>((resolve, reject): void => {
      const abort = (): void => reject(cancelled());
      release = (): void => signal.removeEventListener('abort', abort);
      signal.addEventListener('abort', abort, { once: true });
      void Promise.resolve()
        .then((): Promise<T> => {
          if (signal.aborted) {
            throw cancelled();
          }
          return operation(signal);
        })
        .then(resolve, reject);
    });
  } finally {
    release();
  }
}

/** A page-owned wrapper: never mutates the supplied gateway or its optional capabilities. */
export function createAuthRequiredGateway(
  base: RuntimeDataGateway,
  observe: (event: AuthRequiredEvent) => void,
): { gateway: RuntimeDataGateway; dispose: () => void } {
  const lifetime = new AbortController();
  function receiveStatus(value: unknown): void {
    const status = requiredStatus(value);
    if (status !== undefined) {
      invalidateFinalizationCache(base);
      observe({ type: 'auth-required', status });
    }
  }
  async function execute<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    return withAbortSignals([signal, lifetime.signal], async (combined): Promise<T> => {
      if (combined.aborted) {
        throw cancelled();
      }
      let httpObserved = false;
      const stopObserving = observeQueryHttpError(combined, (status): void => {
        httpObserved = true;
        receiveStatus(status);
      });
      try {
        return await abortable(operation, combined);
      } catch (cause) {
        if (combined.aborted) {
          throw cancelled();
        }
        if (!httpObserved) {
          receiveStatus(authStatus(cause));
        }
        throw cause;
      } finally {
        stopObserving();
      }
    });
  }
  const dimensions = base.fetchDimensionValues;
  const filters = base.fetchFilterCandidates;
  const columns = base.fetchColumnCandidates;
  const definitions = base.fetchMetricDefinitions;
  const gateway: RuntimeDataGateway = {
    get finalizationSource(): RuntimeDataGateway['finalizationSource'] {
      return base.finalizationSource;
    },
    fetchData: (query, context, signal): Promise<DataGatewayResult> =>
      execute((next): Promise<DataGatewayResult> => base.fetchData(query, context, next), signal),
    ...(dimensions
      ? {
          fetchDimensionValues: ((dimension, options): Promise<DimensionValuesResult> =>
            execute(
              (next): Promise<DimensionValuesResult> => dimensions.call(base, dimension, { ...options, signal: next }),
              options?.signal,
            )) as NonNullable<RuntimeDataGateway['fetchDimensionValues']>,
        }
      : {}),
    ...(filters
      ? {
          fetchFilterCandidates: ((request, options): Promise<FilterCandidatesResult> =>
            execute(
              (next): Promise<FilterCandidatesResult> => filters.call(base, request, { signal: next }),
              options.signal,
            )) as NonNullable<RuntimeDataGateway['fetchFilterCandidates']>,
        }
      : {}),
    ...(definitions
      ? {
          fetchMetricDefinitions: (codes, options): Promise<MetricDefinition[]> => {
            return withAbortSignals([options?.signal, lifetime.signal], (signal): Promise<MetricDefinition[]> =>
              abortable(
                (next): Promise<MetricDefinition[]> => definitions.call(base, codes, { ...options, signal: next }),
                signal,
              ),
            );
          },
        }
      : {}),
    ...(columns
      ? {
          fetchColumnCandidates: ((request, context, signal, onProgress): Promise<ColumnCandidatesPage> =>
            execute(
              (next): Promise<ColumnCandidatesPage> => columns.call(base, request, context, next, onProgress),
              signal,
            )) as NonNullable<RuntimeDataGateway['fetchColumnCandidates']>,
        }
      : {}),
  };
  inheritFinalizationCache(gateway, base);
  return {
    gateway: inheritMembershipCandidates(gateway, base),
    dispose(): void {
      lifetime.abort();
    },
  };
}

/** Application observers cannot interrupt cleanup or create unhandled rejections. */
export function notifyAuthRequired(
  callback?: (event: AuthRequiredEvent) => void,
  event?: AuthRequiredEvent,
): void {
  if (!callback || !event) {
    return;
  }
  try {
    void Promise.resolve(callback({ ...event })).catch((): void => {});
  } catch {
    /* Application callback failure does not revive a terminated page. */
  }
}
