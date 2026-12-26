import {
  composeEffectiveQuery,
  computedSnapshots,
  debugWarn,
  intersectQueryFilters,
} from '@metriccanvas/data-execution/runtime';
import {
  conditionSourceIds,
  type DataSnapshot,
  hasPeriodQueryDefault,
  IOC_REGION_FILTER_ID,
  isUnrestrictedIocRegion,
  type Page,
  type QueryDataSource,
  queryFilterIds,
  requiresQueryContext,
} from '@metriccanvas/page/internal';
import { executionSourceKey } from '../execution';
import type { FilterValues } from '../filter-state';
import { sameFilterValues } from '../filter-state/normalize';
import { correctInitialTablePageSize } from '../table/presentation-session';
import {
  captureTableViews,
  demandedSourceIds,
  isSourceGated,
  projectedQuerySources,
} from './helpers';
import type { OrchestratorSessionContext, PageDataSnapshots } from './types';

type TimeRangeEntry = readonly [string, { readonly from: string; readonly to: string }];

/** 隔离单个数据快照订阅方抛出的异常，防止中断其余订阅者通知。 */
export function notifySnapshotSubscriber(
  run: (value: PageDataSnapshots) => void,
  value: PageDataSnapshots,
): void {
  try {
    run(value);
  } catch (cause) {
    console.error('数据快照订阅方回调抛出异常（已隔离）：', cause);
  }
}

export function reusableSnapshot(snapshot?: DataSnapshot): boolean {
  return snapshot?.status === 'ready' || snapshot?.status === 'empty';
}

function buildComputeContext(ctx: OrchestratorSessionContext): {
  currentYear: number;
  modes: Map<string, string[]>;
  ranges: Map<string, { readonly from: string; readonly to: string }>;
} {
  return {
    currentYear: ctx.year,
    modes: new Map(
      [...ctx.values].flatMap(([id, value]): [] | readonly [readonly [string, string[]]] =>
        value.type === 'dimension' ? ([[id, value.values]] as const) : [],
      ),
    ),
    ranges: new Map(
      [...ctx.values].flatMap(([id, value]): [] | readonly [TimeRangeEntry] =>
        value.type === 'timeRange' ? ([[id, { from: value.from, to: value.to }]] as const) : [],
      ),
    ),
  };
}

function isProtectedInitialSource(page: Page, id: string, values: FilterValues): boolean {
  return [...conditionSourceIds(page, id)].some((key): boolean => {
    const source = page.dataSources[key];
    if (source?.source.type !== 'query') {
      return false;
    }
    return (
      requiresQueryContext(source.source.query, page.filters) ||
      hasPeriodQueryDefault(source.source.query, page) ||
      (isUnrestrictedIocRegion(page, IOC_REGION_FILTER_ID, values.get(IOC_REGION_FILTER_ID)) &&
        queryFilterIds(source.source.query).includes(IOC_REGION_FILTER_ID))
    );
  });
}

function inlineInitialSnapshot(source: Page['dataSources'][string]): DataSnapshot | undefined {
  if (source.source.type !== 'inline') {
    return undefined;
  }
  return (
    source.source.rows.length > 0
      ? { status: 'ready', rows: source.source.rows }
      : { status: 'empty' }
  ) as DataSnapshot;
}

function acceptExecutionReceipt(
  ctx: OrchestratorSessionContext,
  id: string,
  source: Page['dataSources'][string],
  protectedSource: boolean,
): DataSnapshot | undefined {
  const { execution } = ctx;
  const receipt = execution?.snapshots.get(id);
  if (protectedSource || ctx.program.preparing(id, ctx.values) || ctx.unsafeReceipts.has(id)) {
    return undefined;
  }
  if (!execution || !receipt) {
    return undefined;
  }
  if (
    !sameFilterValues(ctx.values, execution.filters) ||
    execution.sourceKeys.get(id) !== executionSourceKey(source)
  ) {
    return undefined;
  }
  ctx.matched.add(id);
  return receipt;
}

function checkEmptyIntersection(
  ctx: OrchestratorSessionContext,
  id: string,
  source: Page['dataSources'][string],
): DataSnapshot | undefined {
  try {
    if (source.source.type !== 'query') {
      return undefined;
    }
    const effective = composeEffectiveQuery(
      {
        now: ctx.timeContext.now ?? ctx.timeContext.clock?.() ?? new Date(),
        page: ctx.page,
        filters: ctx.page.filters,
        dataSource: source as QueryDataSource,
      },
      ctx.values,
      0,
      [],
      {},
    );
    if (!intersectQueryFilters(effective)) {
      return { status: 'empty', totalCount: 0 };
    }
  } catch (cause) {
    debugWarn('[MetricCanvas][ORCHESTRATOR] 初始化空交集预检跳过', { sourceId: id, cause });
  }
  return undefined;
}

function initialOrigin(
  source: Page['dataSources'][string],
  receipt?: DataSnapshot,
  empty?: DataSnapshot,
): 'intersection' | 'receipt' | 'inline' | 'initial' {
  if (empty) {
    return 'intersection';
  }
  if (receipt) {
    return 'receipt';
  }
  return source.source.type === 'inline' ? 'inline' : 'initial';
}

export function initializeSessionSnapshots(ctx: OrchestratorSessionContext): void {
  const initialSnapshots = ctx.execution
    ? new Map<string, DataSnapshot>()
    : ctx.program.initialSnapshots({
        roots: [...demandedSourceIds(ctx)],
        conditions: ctx.values,
        views: captureTableViews(ctx),
        selections: ctx.getSelections(),
      });

  for (const id of ctx.ids) {
    const source = ctx.page.dataSources[id];
    let initial = initialSnapshots.get(id);
    if (initial?.status === 'loading') {
      initial = undefined;
    }
    if (!initial) {
      initial = inlineInitialSnapshot(source);
    }
    const protectedSource = isProtectedInitialSource(ctx.page, id, ctx.values);
    const receipt = acceptExecutionReceipt(ctx, id, source, protectedSource);
    if (receipt) {
      initial = receipt;
    }
    const emptySnapshot = checkEmptyIntersection(ctx, id, source);
    if (emptySnapshot) {
      initial = emptySnapshot;
    }
    if (initial && ctx.inspector) {
      ctx.inspector.initial.set(id, initialOrigin(source, receipt, emptySnapshot));
    }
    if (isSourceGated(ctx, id)) {
      if (initial != null && !ctx.initialization.pending.has(id)) {
        ctx.pendingInitial.set(id, initial);
      }
      initial = undefined;
    }
    ctx.raw.set(id, initial ?? { status: 'loading' });
    correctInitialTablePageSize(id, source, ctx.compiled, ctx.tables, initial);
  }
}

export function computeScreenSnapshots(ctx: OrchestratorSessionContext): Map<string, DataSnapshot> {
  const needed = demandedSourceIds(ctx);
  const sources = new Map(
    [...projectedQuerySources(ctx)].filter(([id]): boolean => needed.has(id)),
  );
  const next = computedSnapshots(sources, ctx.raw, buildComputeContext(ctx), {
    allowZeroTotal: true,
  });
  ctx.unionProgress.update(sources, next, ctx.progress);
  for (const id of ctx.ids) {
    if (sources.has(id)) {
      continue;
    }
    const snapshot = ctx.raw.get(id);
    if (snapshot) {
      next.set(id, snapshot.status === 'ready' ? (ctx.snapshots.get(id) ?? snapshot) : snapshot);
    }
  }
  if (ctx.inspector) {
    for (const [id, snapshot] of next) {
      const active = needed.has(id);
      const gated = active && snapshot.status === 'loading' && isSourceGated(ctx, id);
      ctx.inspector.accept(id, snapshot, active, gated, ctx.raw.get(id));
    }
    ctx.inspector.changed();
  }
  return next;
}

function isCompletedProgressStatus(
  preserveError: boolean,
  status?: DataSnapshot['status'],
): boolean {
  if (status === 'ready' || status === 'empty') {
    return true;
  }
  return status === 'error' && !preserveError;
}

function clearCompletedProgress(ctx: OrchestratorSessionContext, next: PageDataSnapshots): void {
  for (const id of ctx.progress.keys()) {
    const status = next.get(id)?.status;
    const preserveError = ctx.page.dataSources[id]?.source.type === 'pagedJoin';
    if (isSourceGated(ctx, id) || isCompletedProgressStatus(preserveError, status)) {
      ctx.progress.delete(id);
    }
  }
}

export function cancelProgressPublish(ctx: OrchestratorSessionContext): void {
  clearTimeout(ctx.progressTimer);
  ctx.progressTimer = undefined;
}

export function publishSessionSnapshots(ctx: OrchestratorSessionContext): void {
  cancelProgressPublish(ctx);
  ctx.snapshots = computeScreenSnapshots(ctx);
  // A single root can finish before its dependencies are published in the shared graph.
  clearCompletedProgress(ctx, ctx.snapshots);
  for (const run of ctx.subscribers) {
    notifySnapshotSubscriber(run, ctx.snapshots);
  }
}

export function scheduleProgressPublish(ctx: OrchestratorSessionContext): void {
  if (ctx.progressTimer !== undefined) {
    return;
  }
  ctx.progressTimer = setTimeout((): void => {
    ctx.progressTimer = undefined;
    if (!ctx.disposed) {
      publishSessionSnapshots(ctx);
    }
  }, 16);
}
