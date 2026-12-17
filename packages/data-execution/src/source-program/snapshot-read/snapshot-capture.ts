import {
  type DataSnapshot,
  type DataSource,
  type DisplayInputsSnapshot,
  type EffectiveQuery,
  type QueryDataSource,
  requiresQueryContext,
  type TableQueryView,
  type TabSelections,
  tableHeaders,
} from '@metriccanvas/page/internal';
import { debugWarn } from '../../debug-warnings';
import { bindQueryResultValues, composeEffectiveQuery } from '../../query/effective-query';
import type { FilterValues } from '../../query/filter-values';
import { intersectQueryFilters } from '../../query/intersect-filters';
import { preservedQueryError } from '../../query/query-error';
import { presentationQuerySources } from '../../query/query-projection';
import { resolveQueryResultInputs } from '../../query/query-result-inputs';
import { rawSnapshot } from '../../snapshots';
import { activeSourceIds, executionSourceIds, visibleSourceIds } from '../compiler';
import {
  applyPinnedQueryOverrides,
  pinnedPlanHasFilters,
  type PinnedSourcePlan,
  resolvePinnedSourcePlans,
} from '../pinned-views';
import {
  checkOrdinaryRange,
  reportInitialSnapshotWarnings,
  reusableInitialSnapshot,
} from '../range-policy';
import { defaultSourceView } from './read-policy';
import { mainTableSearch } from '../slot-search';
import type { ProgramState, SourceRead } from '../types';

export interface FrozenCaptureContext {
  now: Date;
  displayInputs: DisplayInputsSnapshot | undefined;
  filterRevision: number | undefined;
}

function freezeCaptureContext(state: ProgramState): FrozenCaptureContext {
  return {
    now: state.config.now ?? state.config.clock?.() ?? new Date(),
    displayInputs: structuredClone(state.config.displayInputs?.()),
    filterRevision: state.config.filterRevision?.(),
  };
}

export function captureCurrentCandidates(
  state: ProgramState,
  frozen?: FrozenCaptureContext,
): ReturnType<ProgramState['candidateSession']['capture']> {
  const context = frozen ?? freezeCaptureContext(state);
  return state.candidateSession.capture({
    now: context.now,
    displayInputs: context.displayInputs,
    filterRevision: context.filterRevision,
  });
}

function initialIntersection(
  state: ProgramState,
  source: DataSource,
  conditions: FilterValues,
  frozen: FrozenCaptureContext,
): DataSnapshot | undefined {
  if (
    source.source.type !== 'query' ||
    requiresQueryContext(source.source.query, state.page.filters)
  ) {
    return undefined;
  }
  const query = composeEffectiveQuery(
    {
      displayInputs: frozen.displayInputs,
      filterRevision: frozen.filterRevision,
      now: frozen.now,
      page: state.page,
      filters: state.page.filters,
      dataSource: source as QueryDataSource,
    },
    conditions,
    0,
    [],
    {},
  );
  if (!intersectQueryFilters(query)) {
    return { status: 'empty', totalCount: 0 };
  }
}

function resolveCandidateInitialSnapshot(
  state: ProgramState,
  id: string,
  source: DataSource,
  options: {
    view: TableQueryView;
    conditions: FilterValues;
    trusted: boolean;
  },
): DataSnapshot | undefined {
  if (options.trusted && state.defaultConditions(id, options.conditions)) {
    return reusableInitialSnapshot(source, options.view, state.compiled.limits.has(id));
  }
  if (source.source.type === 'inline') {
    return rawSnapshot(source.source.rows);
  }
  return undefined;
}

function initialSourceSnapshot(
  state: ProgramState,
  id: string,
  source: DataSource,
  options: {
    view: TableQueryView;
    conditions: FilterValues;
    frozen: FrozenCaptureContext;
  },
): DataSnapshot {
  const { view, conditions, frozen } = options;
  if (state.native.waiting(id, conditions)) {
    return { status: 'loading' };
  }
  try {
    const trusted = state.candidates.trusted(id, conditions);
    const terminal = trusted ? initialIntersection(state, source, conditions, frozen) : undefined;
    if (terminal) {
      return terminal;
    }
    const initial = resolveCandidateInitialSnapshot(state, id, source, {
      view,
      conditions,
      trusted,
    });
    const diagnostics = { ...state.config.diagnostics, pageId: state.page.id, dataSourceIds: [id] };
    reportInitialSnapshotWarnings(source, initial, diagnostics);
    return initial
      ? checkOrdinaryRange(source, initial, undefined, diagnostics)
      : { status: 'loading' };
  } catch (cause) {
    return { status: 'error', error: preservedQueryError(cause) };
  }
}

export function programInitialSnapshots(
  state: ProgramState,
  request: Pick<SourceRead, 'roots' | 'conditions' | 'views' | 'pinnedViews' | 'selections'>,
): Map<string, DataSnapshot> {
  const frozen = freezeCaptureContext(state);
  captureCurrentCandidates(state, frozen);
  const snapshots = new Map<string, DataSnapshot>();
  const sources = presentationQuerySources(
    state.page,
    {
      declarations: state.page.filters ?? [],
      filters: request.conditions,
      displaySnapshot: frozen.displayInputs,
      filterRevision: frozen.filterRevision,
    },
    request,
  );
  const pinnedPlans = resolvePinnedSourcePlans(
    state.page,
    request.conditions,
    request.views,
    sources,
    request.pinnedViews,
  );
  for (const id of executionSourceIds(state.page, request.roots, sources)) {
    const source = sources.get(id);
    if (!source) {
      continue;
    }
    const pinnedPlan = pinnedPlans.get(id);
    if (pinnedPlan?.kind === 'pruned') {
      snapshots.set(id, { status: 'empty', totalCount: 0 });
      continue;
    }
    if (pinnedPlanHasFilters(pinnedPlan)) {
      snapshots.set(id, { status: 'loading' });
      continue;
    }
    const view =
      pinnedPlan?.view ??
      request.views?.get(id) ??
      defaultSourceView(state.page, id, state.compiled.limits.get(id));
    snapshots.set(
      id,
      initialSourceSnapshot(state, id, source, {
        view,
        conditions: request.conditions,
        frozen,
      }),
    );
  }
  return snapshots;
}

function captureSourceQuery(
  state: ProgramState,
  id: string,
  source: QueryDataSource,
  capture: {
    conditions: FilterValues;
    views: ReadonlyMap<string, TableQueryView>;
    pinnedPlan?: PinnedSourcePlan;
    raw: ReadonlyMap<string, DataSnapshot>;
    sources: ReadonlyMap<string, DataSource>;
    limits: ReadonlyMap<string, number>;
    frozen: FrozenCaptureContext;
  },
): EffectiveQuery | undefined {
  try {
    const { conditions, views, pinnedPlan, raw, sources, limits, frozen } = capture;
    const view = views.get(id) ?? defaultSourceView(state.page, id);
    const query = applyPinnedQueryOverrides(
      composeEffectiveQuery(
        {
          displayInputs: frozen.displayInputs,
          filterRevision: frozen.filterRevision,
          now: frozen.now,
          page: state.page,
          filters: state.page.filters,
          dataSource: source,
          ...(limits.has(id) ? { pagination: { limit: view.pageSize } } : {}),
        },
        conditions,
        state.cascaded.has(id) ? view.pageIndex : 0,
        view.sort,
        tableHeaders(view.predicates),
        mainTableSearch(view.search),
      ),
      pinnedPlan,
    );
    const inputs = resolveQueryResultInputs(source, raw, sources, limits);
    if (inputs.status === 'ready') {
      bindQueryResultValues(query, inputs.values);
    }
    return structuredClone(query);
  } catch (cause) {
    // read owns rejected-source diagnostics; an invalid query cannot be captured.
    debugWarn('[MetricCanvas][SOURCE_PROGRAM] 无法捕获数据源查询定义', { sourceId: id, cause });
    return undefined;
  }
}

function effectiveCaptureViews(
  views: ReadonlyMap<string, TableQueryView>,
  pinnedPlans: ReadonlyMap<string, PinnedSourcePlan>,
): Map<string, TableQueryView> {
  const effectiveViews = new Map(views);
  for (const [id, plan] of pinnedPlans) {
    if (plan.kind === 'active') {
      effectiveViews.set(id, plan.view);
    }
  }
  return effectiveViews;
}

function effectiveCaptureLimits(
  state: ProgramState,
  views: ReadonlyMap<string, TableQueryView>,
): Map<string, number> {
  const limits = new Map(state.compiled.limits);
  for (const [id, view] of views) {
    if (state.compiled.limits.has(id)) {
      limits.set(id, view.pageSize);
    }
  }
  return limits;
}

export interface CaptureQueriesRequest {
  conditions: FilterValues;
  views: ReadonlyMap<string, TableQueryView>;
  raw: ReadonlyMap<string, DataSnapshot>;
  selections?: TabSelections;
  pinnedViews?: ReadonlyMap<string, TableQueryView>;
}

export function programCaptureQueries(
  state: ProgramState,
  request: CaptureQueriesRequest,
): ReadonlyMap<string, EffectiveQuery> {
  const { conditions, views, raw, selections, pinnedViews } = request;
  const frozen = freezeCaptureContext(state);
  captureCurrentCandidates(state, frozen);
  const queries = new Map<string, EffectiveQuery>();
  const context = {
    declarations: state.page.filters ?? [],
    filters: conditions,
    displaySnapshot: frozen.displayInputs,
    filterRevision: frozen.filterRevision,
  };
  const sources = presentationQuerySources(state.page, context, { views, selections });
  const pinnedPlans = resolvePinnedSourcePlans(state.page, conditions, views, sources, pinnedViews);
  const effectiveViews = effectiveCaptureViews(views, pinnedPlans);
  const limits = effectiveCaptureLimits(state, views);
  const roots = selections
    ? activeSourceIds(state.page, selections, context, views)
    : visibleSourceIds(state.page, context, views);
  for (const id of roots) {
    if (pinnedPlans.get(id)?.kind === 'pruned' || state.native.waiting(id, conditions)) {
      continue;
    }
    const source = sources.get(id);
    if (!source || source.source.type !== 'query') {
      continue;
    }
    const query = captureSourceQuery(state, id, source as QueryDataSource, {
      conditions,
      views: effectiveViews,
      pinnedPlan: pinnedPlans.get(id),
      raw,
      sources,
      limits,
      frozen,
    });
    if (query) {
      queries.set(id, query);
    }
  }
  return queries;
}
