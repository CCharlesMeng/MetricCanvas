import {
  conditionSourceIds,
  type DataSnapshot,
  type DataSource,
  type DisplayInputsSnapshot,
  isCombinedDataSource,
  type Page,
  type QueryDataSource,
  queryFilterIds,
  queryResultDependencies,
  requiresQueryContext,
  selectQuerySource,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import {
  observedRunner,
  observeLocalIntersection,
  observePreflightFailure,
} from '../../query/inspection';
import { linkAbortSignals } from '../../abort-signals';
import { createCandidateValidator } from '../../candidates/candidate-validation';
import { computedSnapshots } from '../../compute/snapshots';
import { debugWarn } from '../../debug-warnings';
import { composeEffectiveQuery, emptyBooleanMembership } from '../../query/effective-query';
import { intersectQueryFilters } from '../../query/intersect-filters';
import { preservedQueryError } from '../../query/query-error';
import { presentationQuerySources } from '../../query/query-projection';
import { rawSnapshot } from '../../snapshots';
import { candidateQueryRunner, candidateUnionReader } from '../candidate-priority';
import { executionSourceIds } from '../compiler';
import { describeExportSource } from '../export-diagnostics';
import { pinnedPlanHasFilters, resolvePinnedSourcePlans } from '../pinned-views';
import {
  COMPLETE_READ_TIMEOUT_MS,
  checkOrdinaryRange,
  reportInitialWarnings,
  reusableInitialSnapshot,
} from '../range-policy';
import { executeCombined } from './read-combined';
import { executeOrdinary } from './read-ordinary';
import {
  defaultSourceView,
  readFailureMustPropagate,
  slotSearchFailureMustPropagate,
} from './read-policy';
import { ordinaryScreenProgress } from './screen-progress';
import type {
  FrozenReadRequest,
  ProgramState,
  ReadContext,
  SourceRead,
  SourceUpdate,
} from '../types';

export { defaultSourceView, type FrozenReadRequest, type ReadContext };

function readSignals(controller: AbortController, input: SourceRead): AbortSignal[] {
  return [
    controller.signal,
    ...(input.signal ? [input.signal] : []),
    ...(input.purpose === 'complete'
      ? [AbortSignal.timeout(input.completeReadTimeoutMs ?? COMPLETE_READ_TIMEOUT_MS)]
      : []),
  ];
}

function freezeReadRequest(input: SourceRead, now: Date): SourceRead & { now: Date } {
  return {
    ...input,
    now,
    conditions: structuredClone(new Map(input.conditions)),
    views: input.views && structuredClone(new Map(input.views)),
    pinnedViews: input.pinnedViews && structuredClone(new Map(input.pinnedViews)),
  };
}

function readLimits(
  state: ProgramState,
  request: FrozenReadRequest,
  views: ReadonlyMap<string, TableQueryView>,
): Map<string, number> {
  const limits = new Map(state.compiled.limits);
  for (const [id, query] of request.queries ?? []) {
    if (query.pagination) {
      limits.set(id, query.pagination.limit);
    }
  }
  for (const [id, view] of views) {
    if (state.compiled.limits.has(id)) {
      limits.set(id, view.pageSize);
    }
  }
  return limits;
}

function computeContext(request: FrozenReadRequest): {
  currentYear: number;
  modes: Map<string, string[]>;
  ranges: Map<string, { from: string; to: string }>;
} {
  return {
    currentYear: request.currentYear ?? new Date().getFullYear(),
    modes: new Map(
      [...request.conditions].flatMap(
        ([id, value]): Array<readonly [string, string[]]> =>
          value.type === 'dimension' ? [[id, value.values] as const] : [],
      ),
    ),
    ranges: new Map(
      [...request.conditions].flatMap(
        ([id, value]): Array<readonly [string, { readonly from: string; readonly to: string }]> =>
          value.type === 'timeRange' ? [[id, { from: value.from, to: value.to }] as const] : [],
      ),
    ),
  };
}

function requiredSnapshot(snapshots: ReadonlyMap<string, DataSnapshot>, id: string): DataSnapshot {
  const snapshot = snapshots.get(id);
  if (!snapshot) {
    throw new Error(`Missing completed source snapshot: ${id}`);
  }
  return snapshot;
}

function guardedProgress(
  notify: SourceRead['onProgress'],
  signal: AbortSignal,
): SourceRead['onProgress'] {
  if (!notify) {
    return undefined;
  }
  return (id, progress): void => {
    if (signal.aborted) {
      return;
    }
    notify(id, progress);
    signal.throwIfAborted();
  };
}

function reportError(ctx: ReadContext, id: string, snapshot: DataSnapshot): void {
  if (snapshot.status !== 'error' || snapshot.error.code === 'DQE_CANCELLED') {
    return;
  }
  const fingerprint = `${snapshot.error.code}\n${snapshot.error.message}`;
  if (ctx.reportedErrors.get(id) === fingerprint) {
    return;
  }
  ctx.reportedErrors.set(id, fingerprint);
  console.error(`[MetricCanvas][${snapshot.error.code}] ${snapshot.error.message}`, {
    ...ctx.state.config.diagnostics,
    pageId: ctx.state.page.id,
    ...describeExportSource(ctx.state.page, id),
    ...snapshot.error,
  });
  ctx.request.signal.throwIfAborted();
}

function reportSourceState(
  ctx: ReadContext,
  id: string,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): void {
  reportError(ctx, id, requiredSnapshot(ctx.raw, id));
  const deps = [...executionSourceIds(ctx.state.page, [id], ctx.sources)];
  if (deps.every((dependency): boolean => ctx.raw.has(dependency))) {
    reportError(ctx, id, snapshots.get(id) ?? requiredSnapshot(ctx.raw, id));
  }
}

function hasCandidateWindowFilter(page: Page, query: QueryDataSource['source']['query']): boolean {
  return queryFilterIds(query).some((filterId): boolean => {
    const filter = page.filters?.find((item): boolean => item.id === filterId);
    return filter?.type === 'dimension' && !!filter.candidateWindow;
  });
}

function untrustedSeed(ctx: ReadContext, id: string): boolean {
  const { page, slotSearch } = ctx.state;
  if (ctx.pinnedPlans.has(id) || slotSearch.owns({ page }, id, ctx.request.views)) {
    return true;
  }
  return [...conditionSourceIds(page, id)].some((key): boolean => {
    const source = page.dataSources[key];
    if (source?.source.type !== 'query') {
      return false;
    }
    const query = source.source.query;
    return (
      requiresQueryContext(query, page.filters) ||
      ctx.state.overridesSource(key, ctx.request.conditions) ||
      emptyBooleanMembership(query.filterBindings ?? {}, ctx.request.conditions) ||
      hasCandidateWindowFilter(page, query)
    );
  });
}

function removeUntrustedSeeds(ctx: ReadContext): void {
  for (const id of ctx.raw.keys()) {
    if (untrustedSeed(ctx, id)) {
      ctx.raw.delete(id);
    }
  }
}

function requiredSource(ctx: ReadContext, id: string): DataSource {
  const source = ctx.sources.get(id);
  if (!source) {
    throw new Error('页面数据源不存在');
  }
  return source;
}

function appliedSource(ctx: ReadContext, id: string, source: DataSource): DataSource {
  if (source.source.type !== 'query') {
    return source;
  }
  // Keep branch metadata for context guards; downstream filters need resolved raw fields.
  const applied = {
    ...source,
    fields: selectQuerySource(source as QueryDataSource, ctx.request.conditions).fields,
  };
  ctx.sources.set(id, applied);
  return applied;
}

function rejectCandidate(ctx: ReadContext, id: string, cause: unknown): void {
  if (ctx.request.signal.aborted) {
    throw cause;
  }
  const error = preservedQueryError(cause, '筛选候选校验失败');
  if (error.code === 'DQE_CANCELLED') {
    ctx.raw.set(id, { status: 'error', error });
    return;
  }
  ctx.candidateRejected.add(id);
  debugWarn('[MetricCanvas][SOURCE_PROGRAM] 筛选候选校验失败', {
    sourceId: id,
    code: error.code,
    message: error.message,
    cause,
  });
  ctx.raw.set(id, { status: 'error', error });
}

function contradictorySource(ctx: ReadContext, source: DataSource): boolean {
  if (source.source.type !== 'query') {
    return false;
  }
  const query = composeEffectiveQuery(
    {
      displayInputs: ctx.frozenInputs,
      filterRevision: ctx.frozenRevision,
      now: ctx.request.now,
      page: ctx.state.page,
      filters: ctx.state.page.filters,
      dataSource: source as QueryDataSource,
    },
    ctx.request.conditions,
    0,
    [],
    {},
  );
  return !intersectQueryFilters(query);
}

function sourcePreflightSnapshot(
  ctx: ReadContext,
  source: DataSource,
  id: string,
): DataSnapshot | undefined {
  try {
    if (contradictorySource(ctx, source)) {
      return { status: 'empty', totalCount: 0 };
    }
  } catch (cause) {
    if (readFailureMustPropagate(ctx, cause)) {
      throw cause;
    }
    const error = preservedQueryError(cause);
    if (ctx.request.onQuery) {
      observePreflightFailure(ctx.request.onQuery, id, error.code);
    }
    return { status: 'error', error };
  }
  return undefined;
}

function availableInitial(
  ctx: ReadContext,
  id: string,
  source: DataSource,
  view: TableQueryView,
): DataSnapshot | undefined {
  const { page, config, slotSearch } = ctx.state;
  if (
    pinnedPlanHasFilters(ctx.pinnedPlans.get(id)) ||
    slotSearch.owns({ page }, id, ctx.request.views)
  ) {
    return undefined;
  }
  const canReuse =
    ctx.request.useInitial && ctx.state.defaultConditions(id, ctx.request.conditions);
  const initial = canReuse ? reusableInitialSnapshot(source, view, ctx.limits.has(id)) : undefined;
  if (initial) {
    return checkOrdinaryRange(source, initial, undefined, {
      ...config.diagnostics,
      pageId: page.id,
      dataSourceIds: [id],
    });
  }
  if (source.source.type === 'inline') {
    return rawSnapshot(source.source.rows);
  }
  return undefined;
}

async function executeSource(ctx: ReadContext, id: string): Promise<void> {
  ctx.request.signal.throwIfAborted();
  let source = requiredSource(ctx, id);
  if (ctx.pinnedPlans.get(id)?.kind === 'pruned') {
    ctx.raw.set(id, { status: 'empty', totalCount: 0 });
    return;
  }
  try {
    const preparation = ctx.state.native.ensure(id, ctx.request.conditions, ctx.request.signal);
    if (preparation) {
      await preparation;
    }
    if (ctx.candidates.requires(id)) {
      await ctx.candidates.verify(id, ctx.request.conditions, ctx.request.signal);
    }
  } catch (cause) {
    rejectCandidate(ctx, id, cause);
    return;
  }
  source = appliedSource(ctx, id, source);
  if (ctx.raw.has(id)) {
    return;
  }
  const view = ctx.views.get(id) ?? defaultSourceView(ctx.state.page, id, ctx.limits.get(id));
  const preflight = sourcePreflightSnapshot(ctx, source, id);
  if (preflight) {
    if (preflight.status === 'empty' && ctx.request.onQuery) {
      observeLocalIntersection(ctx.request.onQuery, id);
    }
    ctx.raw.set(id, preflight);
    return;
  }
  const initial = availableInitial(ctx, id, source, view);
  if (initial) {
    reportInitialWarnings(source, {
      ...ctx.state.config.diagnostics,
      pageId: ctx.state.page.id,
      dataSourceIds: [id],
    });
    ctx.raw.set(id, initial);
    return;
  }
  const missing = queryResultDependencies(source).filter((depId): boolean => !ctx.raw.has(depId));
  if (missing.length > 0) {
    await Promise.all(missing.map((depId): Promise<void> => runSourceTask(ctx, depId)));
  }
  if (ctx.raw.has(id)) {
    return;
  }
  if (isCombinedDataSource(source)) {
    await executeCombined(ctx, id, source, view);
    return;
  }
  await executeOrdinary(ctx, id, source as QueryDataSource, view);
}

function runSourceTask(ctx: ReadContext, id: string): Promise<void> {
  let task = ctx.tasks.get(id);
  if (!task) {
    task = executeSource(ctx, id).catch((cause: unknown): void => {
      if (slotSearchFailureMustPropagate(ctx, id)) {
        // Member reads may wrap cancellation in a query error. Restore the caller's reason.
        ctx.request.signal.throwIfAborted();
        throw cause;
      }
      ctx.raw.set(id, { status: 'error', error: preservedQueryError(cause) });
    });
    ctx.tasks.set(id, task);
  }
  return task;
}

function sourceProjection(
  ctx: ReadContext,
  id: string,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): DataSnapshot {
  const deps = [...executionSourceIds(ctx.state.page, [id], ctx.sources)];
  return deps.every((dependency): boolean => ctx.raw.has(dependency))
    ? (snapshots.get(id) ?? requiredSnapshot(ctx.raw, id))
    : { status: 'loading' };
}

function publishOrdinaryProgress(
  ctx: ReadContext,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): void {
  if (ctx.request.purpose === 'complete' || !ctx.request.onProgress) {
    return;
  }
  for (const id of ctx.request.roots) {
    const status = snapshots.get(id)?.status;
    if (status === 'ready' || status === 'empty') {
      continue;
    }
    const progress = ordinaryScreenProgress(snapshots, ctx.sources.get(id), ctx.raw.get(id));
    if (progress) {
      ctx.request.onProgress(id, progress);
    }
  }
}

interface ReadExecution {
  scope: string;
  execution: ReturnType<typeof candidateQueryRunner>;
  currentUnion: ReturnType<typeof candidateUnionReader>;
  candidates: ReturnType<typeof createCandidateValidator>;
  frozenInputs?: DisplayInputsSnapshot;
  frozenRevision?: number;
}

function createReadContext(
  state: ProgramState,
  request: FrozenReadRequest,
  { scope, execution, currentUnion, candidates, frozenInputs, frozenRevision }: ReadExecution,
): ReadContext {
  const sources = presentationQuerySources(
    state.page,
    {
      declarations: state.page.filters ?? [],
      filters: request.conditions,
      displaySnapshot: frozenInputs,
      filterRevision: frozenRevision,
    },
    request,
  );
  const ids = executionSourceIds(state.page, request.roots, sources);
  const raw = new Map(request.seeds);
  const views = new Map(request.views);
  const pinnedPlans = resolvePinnedSourcePlans(
    state.page,
    request.conditions,
    views,
    sources,
    request.pinnedViews,
  );
  for (const [id, plan] of pinnedPlans) {
    if (plan.kind === 'active') {
      views.set(id, plan.view);
    }
  }
  const ctx: ReadContext = {
    state,
    request,
    frozenInputs,
    frozenRevision,
    scope,
    execution,
    currentUnion,
    candidates,
    sources,
    ids,
    raw,
    views,
    pinnedPlans,
    queries: new Map(),
    initials: new Map(),
    corrections: new Map(),
    candidateRejected: new Set(),
    reportedErrors: new Map(),
    limits: readLimits(state, request, views),
    tasks: new Map(),
  };
  removeUntrustedSeeds(ctx);
  return ctx;
}

function candidateMarker(ctx: ReadContext, id: string): { candidateRejected?: true } {
  return ctx.candidateRejected.has(id) ? { candidateRejected: true } : {};
}

function activeComputedSnapshots(
  ctx: ReadContext,
  context: ReturnType<typeof computeContext>,
  allowZeroTotal: boolean,
): Map<string, DataSnapshot> {
  // Sources outside this read cannot create spurious missing-compute errors.
  const active = new Map(
    [...ctx.sources].filter(([id]): boolean => ctx.ids.has(id) || ctx.raw.has(id)),
  );
  return computedSnapshots(active, ctx.raw, context, { allowZeroTotal });
}

export async function* readSourceProgram(
  state: ProgramState,
  input: SourceRead,
): AsyncGenerator<SourceUpdate> {
  const controller = new AbortController();
  const signals = readSignals(controller, input);
  const frozenRevision = input.filterRevision ?? state.config.filterRevision?.();
  const frozenInputs = structuredClone(input.displayInputs ?? state.config.displayInputs?.());
  const now = input.now ?? state.config.now ?? state.config.clock?.() ?? new Date();
  input.signal?.throwIfAborted();
  const candidateScope = state.candidateSession.capture({
    displayInputs: frozenInputs,
    filterRevision: frozenRevision,
    now,
  });
  const frozen = freezeReadRequest(input, now);
  const execution = observedRunner(
    candidateQueryRunner(state.runner, frozen.background),
    input.onQuery,
  );
  const currentUnion = candidateUnionReader(state.union, execution, frozen.background);
  const candidates = createCandidateValidator(state.page, candidateScope.gateway, {
    displayInputs: (): DisplayInputsSnapshot | undefined => frozenInputs,
    filterRevision: (): number => frozenRevision ?? 0,
    now: frozen.now,
  });
  const scope = state.sourceReadScope(frozen.freshness, frozenInputs);
  const linked = linkAbortSignals([...signals, candidateScope.signal]);
  const request: FrozenReadRequest = {
    ...frozen,
    signal: linked.signal,
    onProgress: guardedProgress(frozen.onProgress, linked.signal),
  };
  try {
    const ctx = createReadContext(state, request, {
      scope,
      execution,
      currentUnion,
      candidates,
      frozenInputs,
      frozenRevision,
    });
    const context = computeContext(request);
    const allowZeroTotal = request.purpose !== 'complete';
    // Dependency graph execution is shared by all consumers. Stream complete source terminals.
    const pending = new Map(
      [...ctx.ids].map((id): [string, Promise<string>] => [
        id,
        runSourceTask(ctx, id).then((): string => id),
      ]),
    );
    void Promise.allSettled(pending.values());
    while (pending.size > 0) {
      // On resume, check cancellation before waiting for another task.
      request.signal.throwIfAborted();
      const id = await Promise.race(pending.values());
      pending.delete(id);
      request.signal.throwIfAborted();
      const snapshots = activeComputedSnapshots(ctx, context, allowZeroTotal);
      publishOrdinaryProgress(ctx, snapshots);
      reportSourceState(ctx, id, snapshots);
      request.signal.throwIfAborted();
      yield {
        ...candidateMarker(ctx, id),
        sourceId: id,
        snapshot: sourceProjection(ctx, id, snapshots),
        raw: requiredSnapshot(ctx.raw, id),
        initial: ctx.initials.get(id),
        viewCorrection: ctx.corrections.get(id),
        query: ctx.queries.get(id),
      };
    }
    request.signal.throwIfAborted();
    // Raw success can precede compute dependencies. Publish final projections after all settle.
    const finalSnapshots = activeComputedSnapshots(ctx, context, allowZeroTotal);
    for (const id of ctx.ids) {
      if ((state.compiled.sources.get(id)?.compute?.length ?? 0) > 0) {
        request.signal.throwIfAborted();
        const snapshot = requiredSnapshot(finalSnapshots, id);
        reportError(ctx, id, snapshot);
        yield {
          ...candidateMarker(ctx, id),
          sourceId: id,
          snapshot,
          raw: requiredSnapshot(ctx.raw, id),
        };
      }
    }
  } finally {
    controller.abort();
    linked.dispose();
    if (request.freshness === 'refresh' || scope !== state.contextScope) {
      state.runner.forgetScope(scope);
    }
  }
}
