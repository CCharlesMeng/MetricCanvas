import { debugWarn, preservedQueryError } from '@metriccanvas/data-execution/runtime';
import {
  affectedSourceIds,
  comparisonFilterIds,
  conditionSourceIds,
  type DataSnapshot,
  fieldSelectionIds,
  flattenPageComponents,
  nativeSourceFilterIds,
} from '@metriccanvas/page/internal';
import { filterBlockedIds, type FilterValues } from '../filter-state';
import { reconcileTableSources } from '../table/presentation-session';
import {
  buildTableContext,
  captureLocalTableViews,
  captureTableViews,
  computeProjectionKeys,
  demandedSourceIds,
  initializePendingTableDefaults,
  isSourceGated,
  pinnedFollowSourceIds,
  queryCondition,
  reusableSnapshot,
} from './helpers';
import { publishSessionSnapshots, scheduleProgressPublish } from './snapshots';
import type { OrchestratorSessionContext } from './types';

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
  for (const id of [...changed]) {
    for (const pinnedId of pinnedFollowSourceIds(ctx.page, id)) {
      changed.add(pinnedId);
    }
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

async function fetchSourceRoot(
  ctx: OrchestratorSessionContext,
  root: string,
  controller: AbortController,
  {
    capturedToken,
    generation,
    seeds,
    freshness,
  }: {
    capturedToken: number | undefined;
    generation: number | undefined;
    seeds: Map<string, DataSnapshot>;
    freshness: 'refresh' | 'reuse';
  },
): Promise<void> {
  try {
    for await (const update of ctx.program.read({
      roots: [root],
      conditions: ctx.values,
      views: captureTableViews(ctx),
      pinnedViews: captureLocalTableViews(ctx),
      selections: ctx.getSelections(),
      seeds,
      currentYear: ctx.year,
      signal: controller.signal,
      freshness,
      onProgress(sourceId, value): void {
        if (
          ctx.disposed ||
          controller.signal.aborted ||
          sourceId !== root ||
          ctx.tokens.get(root) !== capturedToken
        ) {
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
  const generations = new Map([...ctx.tables].map(([id, session]): [string, number] => [id, session.generation]));
  const seeds = new Map(ctx.raw);
  for (const id of targets) {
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
  const targets = new Set([...demanded].filter((id): boolean => ctx.ids.has(id) && affected.has(id)));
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
    dispatchTargetFetch(ctx, root, capturedTokens, generations, seeds);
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

function collectFilterInvalidationTargets(
  ctx: OrchestratorSessionContext,
  changed: ReadonlySet<string>,
): Set<string> {
  const targets = new Set(
    [...ctx.ids].filter((id): boolean =>
      [...conditionSourceIds(ctx.page, id)].some((key): boolean =>
        nativeSourceFilterIds(ctx.page, key, ctx.hasMembershipCandidates).some((filterId): boolean =>
          changed.has(filterId),
        ),
      ),
    ),
  );
  for (const component of flattenPageComponents(ctx.page)) {
    if (
      component.type === 'table' &&
      fieldSelectionIds(component.props).some((id): boolean => changed.has(id))
    ) {
      ctx.tables.get(component.data.main)?.resetPresentation();
      targets.add(component.data.main);
      for (const pinnedId of pinnedFollowSourceIds(ctx.page, component.data.main)) {
        targets.add(pinnedId);
      }
    }
  }
  return targets;
}

export function handleFilterChange(ctx: OrchestratorSessionContext, next: FilterValues): void {
  if (!ctx.primed) {
    ctx.primed = true;
    return;
  }
  const changed = new Set(
    [...new Set([...ctx.values.keys(), ...next.keys()])].filter(
      (id): boolean => queryCondition(ctx.values.get(id)) !== queryCondition(next.get(id)),
    ),
  );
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

  const directTargets = collectFilterInvalidationTargets(ctx, changed);
  const resetTargets = affectedSourceIds(ctx.page.dataSources, directTargets, false);
  const targets = new Set([
    ...directTargets,
    ...reconcileSessionColumns(ctx),
    ...reconcileSessionDemand(ctx),
  ]);
  for (const id of affectedSourceIds(ctx.page.dataSources, targets, false)) {
    if (resetTargets.has(id)) {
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
    refetchSources(ctx, targets, false, true);
  }
  if (changed.size > 0) {
    publishSessionSnapshots(ctx);
  }
}
