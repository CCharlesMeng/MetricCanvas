import { type QueryObservation, debugWarn, preservedQueryError } from '@metriccanvas/data-execution/runtime';
import {
  affectedSourceIds,
  comparisonFilterIds,
  type DataSnapshot,
} from '@metriccanvas/page/internal';
import { filterBlockedIds, type FilterValues, resolveFilterValueDiff } from '../filter-state';
import {
  pinnedFollowSourceIds,
  resolvePageTableFilterReset,
} from '../table/filter-reset-policy';
import {
  initializePendingTableDefaults,
  reconcileTableSources,
} from '../table/presentation-session';
import {
  buildTableContext,
  captureLocalTableViews,
  captureTableViews,
  computeProjectionKeys,
  demandedSourceIds,
  isSourceGated,
} from './helpers';
import {
  publishSessionSnapshots,
  reusableSnapshot,
  scheduleProgressPublish,
} from './snapshots';
import type { OrchestratorSessionContext } from './types';

type Trigger = NonNullable<import('../inspection/model').InspectionRecord['trigger']>;

export function reconcileSessionColumns(ctx: OrchestratorSessionContext): Set<string> {
  const context = buildTableContext(ctx);
  const initialized = initializePendingTableDefaults(
    ctx.page,
    ctx.tables,
    ctx.initialization.pending,
    context,
    { limits: ctx.compiled.limits, restored: ctx.initialViews },
  );
  const changed = new Set([
    ...initialized,
    ...reconcileTableSources(ctx.page, ctx.tables, context),
  ]);
  const pinnedTargets: string[] = [];
  for (const id of changed) {
    pinnedTargets.push(...pinnedFollowSourceIds(ctx.page, id));
  }
  for (const pinnedId of pinnedTargets) {
    changed.add(pinnedId);
  }
  return changed;
}

export function reconcileSessionDemand(ctx: OrchestratorSessionContext): Set<string> {
  const next = demandedSourceIds(ctx);
  const nextKeys = computeProjectionKeys(ctx);
  const changed = new Set<string>();
  for (const id of next) {
    const key = nextKeys.get(id);
    const projectionChanged = ctx.projectedKeys.get(id) !== key;
    if (projectionChanged || (!ctx.presentationIds.has(id) && !reusableSnapshot(ctx.raw.get(id)))) {
      changed.add(id);
    }
    // An inactive tab has no current consumer projection. Keep its last active key.
    ctx.projectedKeys.set(id, key);
  }
  const deactivated = [...ctx.presentationIds].filter((id): boolean => !next.has(id));
  for (const id of new Set([...deactivated, ...changed])) {
    if (ctx.page.dataSources[id]?.source.type === 'inline') {
      continue;
    }
    ctx.tokens.set(id, (ctx.tokens.get(id) ?? 0) + 1);
    ctx.requests.get(id)?.abort();
    ctx.pendingInitial.delete(id);
    ctx.matched.delete(id);
    if (changed.has(id) || !reusableSnapshot(ctx.raw.get(id))) {
      ctx.raw.set(id, { status: 'loading' });
    }
    if (changed.has(id)) {
      ctx.resumed.add(id);
    }
  }
  ctx.presentationIds = next;
  return changed;
}

function isStaleSourceProgress(
  ctx: OrchestratorSessionContext,
  root: string,
  controller: AbortController,
  sourceId: string,
  capturedToken?: number,
): boolean {
  if (ctx.disposed || controller.signal.aborted) {
    return true;
  }
  return sourceId !== root || ctx.tokens.get(root) !== capturedToken;
}

async function fetchSourceRoot(
  ctx: OrchestratorSessionContext,
  root: string,
  controller: AbortController,
  {
    capturedToken,
    trigger,
    generation,
    seeds,
    freshness,
  }: {
    capturedToken?: number;
    trigger: Trigger;
    generation?: number;
    seeds: Map<string, DataSnapshot>;
    freshness: 'refresh' | 'reuse';
  },
): Promise<void> {
  const inspector = ctx.inspector;
  try {
    for await (const update of ctx.program.read({
      roots: [root],
      onQuery: inspector && Object.assign((fact: QueryObservation): void => {
        inspector.record(root, fact, !isStaleSourceProgress(ctx, root, controller, root, capturedToken), capturedToken, trigger);
      }, { captureFailure: inspector.captureFailure }),
      conditions: ctx.values,
      views: captureTableViews(ctx),
      pinnedViews: captureLocalTableViews(ctx),
      selections: ctx.getSelections(),
      seeds,
      currentYear: ctx.year,
      signal: controller.signal,
      freshness,
      onProgress(sourceId, value): void {
        if (isStaleSourceProgress(ctx, root, controller, sourceId, capturedToken)) {
          return;
        }
        if (value.viewCorrection != null && generation !== undefined) {
          ctx.tables.get(root)?.correct(value.viewCorrection, generation);
        }
        ctx.progress.set(root, value);
        scheduleProgressPublish(ctx);
      },
    })) {
      if (ctx.disposed || ctx.tokens.get(root) !== capturedToken || update.sourceId !== root) {
        continue;
      }
      if (update.viewCorrection) {
        if (ctx.compiled.automatic.has(root)) {
          ctx.compiled.limits.set(root, update.viewCorrection.pageSize);
        }
        if (generation !== undefined) {
          ctx.tables.get(root)?.correct(update.viewCorrection, generation);
        }
      }
      ctx.raw = new Map(ctx.raw).set(root, update.raw);
      publishSessionSnapshots(ctx);
    }
  } catch (cause) {
    if (!ctx.disposed && !controller.signal.aborted && ctx.tokens.get(root) === capturedToken) {
      ctx.raw.set(root, { status: 'error', error: preservedQueryError(cause, '页面取数未完成') });
      publishSessionSnapshots(ctx);
    }
  } finally {
    if (ctx.requests.get(root) === controller) {
      ctx.requests.delete(root);
    }
  }
}

function dispatchTargetFetch(
  ctx: OrchestratorSessionContext,
  root: string,
  capturedTokens: ReadonlyMap<string, number>,
  generations: ReadonlyMap<string, number>,
  seeds: Map<string, DataSnapshot>,
  trigger: Trigger,
): void {
  ctx.requests.get(root)?.abort();
  void ctx.program.prepareInputs(root, ctx.values).catch((cause: unknown): void => {
    if (ctx.disposed || preservedQueryError(cause).code === 'DQE_CANCELLED') {
      return;
    }
    debugWarn('[MetricCanvas][ORCHESTRATOR] 预准备输入失败（将由源读取上报）', {
      sourceId: root,
      cause,
    });
  });
  if (isSourceGated(ctx, root)) {
    ctx.raw.set(root, { status: 'loading' });
    publishSessionSnapshots(ctx);
    return;
  }
  const receipt = ctx.pendingInitial.get(root);
  if (receipt) {
    ctx.pendingInitial.delete(root);
    ctx.raw.set(root, receipt);
    publishSessionSnapshots(ctx);
    return;
  }
  const controller = new AbortController();
  ctx.requests.set(root, controller);
  const freshness = ctx.resumed.delete(root) ? ('refresh' as const) : ('reuse' as const);
  void fetchSourceRoot(ctx, root, controller, {
    capturedToken: capturedTokens.get(root),
    trigger,
    generation: generations.get(root),
    seeds,
    freshness,
  });
}

function prepareRefetchTargets(
  ctx: OrchestratorSessionContext,
  targets: ReadonlySet<string>,
  changed: ReadonlySet<string>,
  firstRead: boolean,
  releaseInitial: boolean,
): {
  capturedTokens: Map<string, number>;
  generations: Map<string, number>;
  seeds: Map<string, DataSnapshot>;
} {
  if (!firstRead && !releaseInitial) {
    for (const id of targets) {
      ctx.pendingInitial.delete(id);
    }
  }
  for (const id of targets) {
    ctx.tokens.set(id, (ctx.tokens.get(id) ?? 0) + 1);
    if (!changed.has(id)) {
      ctx.tables.get(id)?.resetPage();
    }
    ctx.tables.get(id)?.invalidate();
  }
  const capturedTokens = new Map(ctx.tokens);
  const generations = new Map(
    [...ctx.tables].map(([id, session]): [string, number] => [id, session.generation]),
  );
  const seeds = new Map(ctx.raw);
  for (const id of targets) {
    if (!ctx.pendingInitial.has(id)) {
      ctx.inspector?.begin(id);
    }
    ctx.unionProgress.reset(id);
    ctx.progress.delete(id);
    seeds.delete(id);
    if (!firstRead) {
      ctx.raw.set(id, { status: 'loading' });
    }
  }
  return { capturedTokens, generations, seeds };
}

export function refetchSources(
  ctx: OrchestratorSessionContext,
  initialChanged: Set<string>,
  firstRead = false,
  releaseInitial = false,
  trigger: Trigger = 'viewChange',
): void {
  if (ctx.disposed) {
    return;
  }
  const changed = new Set([
    ...initialChanged,
    ...reconcileSessionColumns(ctx),
    ...reconcileSessionDemand(ctx),
  ]);
  if (!changed.size) {
    return;
  }
  const demanded = demandedSourceIds(ctx);
  const affected = firstRead ? changed : affectedSourceIds(ctx.page.dataSources, changed, false);
  // Submit ready roots in active section/component order, independently of invalidation order.
  const targets = new Set(
    [...demanded].filter((id): boolean => ctx.ids.has(id) && affected.has(id)),
  );
  const { capturedTokens, generations, seeds } = prepareRefetchTargets(
    ctx,
    targets,
    changed,
    firstRead,
    releaseInitial,
  );
  if (!firstRead) {
    publishSessionSnapshots(ctx);
  }
  for (const root of targets) {
    dispatchTargetFetch(ctx, root, capturedTokens, generations, seeds, trigger);
  }
}

function invalidateChangedFacts(ctx: OrchestratorSessionContext, changed: Set<string>): void {
  const nextKey = JSON.stringify(ctx.timeContext.displayInputs?.());
  if (nextKey === ctx.factKey) {
    return;
  }
  ctx.pendingInitial.clear();
  ctx.factKey = nextKey;
  for (const id of comparisonFilterIds(ctx.page)) {
    changed.add(id);
  }
  for (const filter of ctx.page.filters ?? []) {
    const hasAvailability =
      (filter.type === 'timeRange' || filter.type === 'timePoint') && filter.availability != null;
    const hasCandidateWindow = filter.type === 'dimension' && filter.candidateWindow != null;
    if (hasAvailability || hasCandidateWindow) {
      changed.add(filter.id);
    }
  }
}

export function handleFilterChange(ctx: OrchestratorSessionContext, next: FilterValues): void {
  if (!ctx.primed) {
    ctx.primed = true;
    return;
  }
  const changed = new Set(resolveFilterValueDiff(ctx.values, next, ctx.filters));
  if (changed.size > 0) {
    ctx.pendingInitial.clear();
  }
  invalidateChangedFacts(ctx, changed);
  const nextBlocked = new Set(filterBlockedIds(ctx.filters));
  for (const id of new Set([...ctx.blocked, ...nextBlocked])) {
    if (ctx.blocked.has(id) !== nextBlocked.has(id)) {
      changed.add(id);
    }
  }
  ctx.blocked = nextBlocked;
  ctx.values = next;

  const resetPlan = resolvePageTableFilterReset(ctx.page, changed, {
    sourceIds: ctx.ids,
    hasMembershipCandidates: ctx.hasMembershipCandidates,
  });
  for (const id of resetPlan.presentationResetSourceIds) {
    ctx.tables.get(id)?.resetPresentation();
  }
  const targets = new Set([
    ...resetPlan.directInvalidationSourceIds,
    ...reconcileSessionColumns(ctx),
    ...reconcileSessionDemand(ctx),
  ]);
  for (const id of affectedSourceIds(ctx.page.dataSources, targets, false)) {
    if (resetPlan.pageResetSourceIds.has(id)) {
      ctx.tables.get(id)?.resetPage();
    }
    if (!ctx.ids.has(id) || ctx.page.dataSources[id]?.source.type === 'inline') {
      continue;
    }
    ctx.tokens.set(id, (ctx.tokens.get(id) ?? 0) + 1);
    ctx.requests.get(id)?.abort();
    ctx.raw.set(id, { status: 'loading' });
  }
  if (targets.size > 0) {
    refetchSources(ctx, targets, false, true, 'filterChange');
  }
  if (changed.size > 0) {
    publishSessionSnapshots(ctx);
  }
}
