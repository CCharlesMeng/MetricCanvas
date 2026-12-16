import {
  composeEffectiveQuery,
  computedSnapshots,
  debugWarn,
  intersectQueryFilters,
} from '@metriccanvas/data-execution/runtime';
import type { DataSnapshot, Page, QueryDataSource } from '@metriccanvas/page/internal';
import { executionSourceKey } from '../execution';
import {
  buildComputeContext,
  captureTableViews,
  correctInitialTablePageSize,
  demandedSourceIds,
  isProtectedInitialSource,
  isSourceGated,
  notifySnapshotSubscriber,
  projectedQuerySources,
  sameFilterValues,
} from './helpers';
import type { OrchestratorSessionContext, PageDataSnapshots } from './types';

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
  if (
    protectedSource ||
    ctx.program.preparing(id, ctx.values) ||
    ctx.unsafeReceipts.has(id) ||
    !execution ||
    !receipt ||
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
    if (isSourceGated(ctx, id)) {
      if (initial != null && !ctx.initialization.pending.has(id)) {
        ctx.pendingInitial.set(id, initial);
      }
      initial = undefined;
    }
    ctx.raw.set(id, initial ?? { status: 'loading' });
    correctInitialTablePageSize(id, source, initial, ctx.compiled, ctx.tables);
  }
}

export function computeScreenSnapshots(ctx: OrchestratorSessionContext): Map<string, DataSnapshot> {
  const needed = demandedSourceIds(ctx);
  const sources = new Map([...projectedQuerySources(ctx)].filter(([id]): boolean => needed.has(id)));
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
  return next;
}

function clearCompletedProgress(ctx: OrchestratorSessionContext, next: PageDataSnapshots): void {
  for (const id of ctx.progress.keys()) {
    const status = next.get(id)?.status;
    const preserveError = ctx.page.dataSources[id]?.source.type === 'pagedJoin';
    if (
      isSourceGated(ctx, id) ||
      status === 'ready' ||
      status === 'empty' ||
      (status === 'error' && !preserveError)
    ) {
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
