import {
  declaredPaginationLimit,
  type Page,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { withAbortSignals } from '../../abort-signals';
import { MIN_DQE_TIMEOUT_MS } from '../../dqe-timeout';
import { preservedQueryError } from '../../query/query-error';
import { SourceRangeError } from '../range-policy';
import type { ReadContext } from '../types';

export function defaultSourceView(page: Page, id: string, pageSize?: number): TableQueryView {
  const raw = page.dataSources[id]?.source;
  if (raw?.type === 'pagedJoin' || raw?.type === 'pagedUnion') {
    return {
      pageIndex: 0,
      pageSize: pageSize ?? raw.pagination.pageSize,
      sort: structuredClone(raw.ordering.default),
      predicates: [],
    };
  }
  const defaultPageSize = raw?.type === 'query' ? (declaredPaginationLimit(raw.query) ?? 20) : 20;
  return { pageIndex: 0, pageSize: pageSize ?? defaultPageSize, sort: [], predicates: [] };
}

/**
 * Shared failure propagation contract for source reads:
 * - Any aborted read must propagate cancellation rather than publishing an error snapshot.
 * - Complete reads propagate failures unless `allowPartial` is enabled for a non-range error.
 * - `SourceRangeError` always propagates in complete reads even when `allowPartial` is true.
 */
export function readFailureMustPropagate(ctx: ReadContext, cause: unknown): boolean {
  return (
    ctx.request.signal.aborted ||
    (ctx.request.purpose === 'complete' &&
      (!ctx.request.allowPartial || cause instanceof SourceRangeError))
  );
}

/**
 * Screen-mode cross-slot search failures are converted to error snapshots in `runSourceTask`;
 * all other thrown task failures (including aborts and complete reads) propagate to the caller.
 */
export function slotSearchFailureMustPropagate(ctx: ReadContext, id: string): boolean {
  return (
    !ctx.views.get(id)?.search?.data ||
    ctx.request.purpose === 'complete' ||
    ctx.request.signal.aborted
  );
}

/** Combines the read's linked `AbortSignal` with an optional screen-read DQE timeout. */
export function runWithOptionalScreenTimeout<T>(
  ctx: ReadContext,
  useScreenTimeout: boolean,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = useScreenTimeout ? AbortSignal.timeout(MIN_DQE_TIMEOUT_MS) : undefined;
  return withAbortSignals([ctx.request.signal, timeout], run);
}

/** Applies the shared failure propagation boundary for combined read strategies. */
export function handleReadStrategyFailure(ctx: ReadContext, id: string, cause: unknown): void {
  if (readFailureMustPropagate(ctx, cause)) {
    throw cause;
  }
  ctx.raw.set(id, { status: 'error', error: preservedQueryError(cause) });
}
