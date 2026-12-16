import {
  activeSourceIds,
  automaticQueryPageSize,
  type compileSources,
  defaultSourceView,
  initialTableViews,
  presentationQuerySources,
} from '@metriccanvas/data-execution/runtime';
import {
  type ConditionContext,
  conditionSourceIds,
  type DataSnapshot,
  flattenPageComponents,
  hasPeriodQueryDefault,
  IOC_REGION_FILTER_ID,
  isPagedJoinQuery,
  isUnrestrictedIocRegion,
  nativeSourceFilterIds,
  type Page,
  type QueryDataSource,
  queryFilterIds,
  queryResultDependencies,
  requiresQueryContext,
  type TableQueryView,
  tablePinnedFollowsFilters,
  tablePinnedSlots,
} from '@metriccanvas/page/internal';
import type { FilterValue, FilterValues } from '../filter-state';
import type { TableSession } from '../table/session';
import type { OrchestratorSessionContext, PageDataSnapshots } from './types';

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

export function reusableSnapshot(snapshot: DataSnapshot | undefined): boolean {
  return snapshot?.status === 'ready' || snapshot?.status === 'empty';
}

export function sameFilterValues(left: FilterValues, right: FilterValues): boolean {
  return [...new Set([...left.keys(), ...right.keys()])].every(
    (id): boolean => JSON.stringify(left.get(id)) === JSON.stringify(right.get(id)),
  );
}

export function queryCondition(value: FilterValue | undefined): string | undefined {
  return JSON.stringify(
    value?.type === 'timeRange'
      ? {
          type: value.type,
          mode: value.mode,
          selection: value.selection,
          from: value.from,
          to: value.to,
        }
      : value,
  );
}

export function initialTableView(
  page: Page,
  id: string,
  limit: number | undefined,
  views: ReadonlyMap<string, TableQueryView>,
): TableQueryView {
  return views.get(id) ?? defaultSourceView(page, id, limit);
}

export function correctInitialTablePageSize(
  id: string,
  source: Page['dataSources'][string],
  initial: DataSnapshot | undefined,
  compiled: ReturnType<typeof compileSources>,
  sessions: ReadonlyMap<string, TableSession>,
): void {
  if (!compiled.automatic.has(id) || source.source.type !== 'query') {
    return;
  }
  const size = automaticQueryPageSize(source as QueryDataSource, initial);
  const session = sessions.get(id);
  if (!size || !session) {
    return;
  }
  compiled.limits.set(id, size);
  session.correct({ ...session.snapshot(), pageSize: size }, session.generation);
}

export function initializePendingTableDefaults(
  page: Page,
  sessions: ReadonlyMap<string, TableSession>,
  pending: Set<string>,
  context: ConditionContext,
  {
    limits,
    restored,
  }: { limits: ReadonlyMap<string, number>; restored: ReadonlyMap<string, TableQueryView> },
): Set<string> {
  if (!pending.size) {
    return new Set();
  }
  const next = initialTableViews(page, context, restored, limits);
  const changed = new Set<string>();
  for (const id of pending) {
    if (next.pending.has(id)) {
      continue;
    }
    const view = next.views.get(id);
    if (view) {
      sessions.get(id)?.initializeDefaults(view, next.defaults.get(id));
    }
    pending.delete(id);
    changed.add(id);
  }
  return changed;
}

export function buildTableContext(ctx: OrchestratorSessionContext): ConditionContext {
  return {
    declarations: ctx.page.filters ?? [],
    filters: ctx.values,
    displaySnapshot: ctx.timeContext.displayInputs?.(),
    filterRevision: ctx.timeContext.filterRevision?.(),
  };
}

export function captureTableViews(ctx: OrchestratorSessionContext): Map<string, TableQueryView> {
  return new Map([...ctx.tables].map(([id, session]): [string, TableQueryView] => [id, session.snapshot()]));
}

export function captureLocalTableViews(
  ctx: OrchestratorSessionContext,
): Map<string, TableQueryView> | undefined {
  return ctx.localTableViews.size > 0
    ? new Map(
        [...ctx.localTableViews].map(([id, view]): [string, TableQueryView] => [
          id,
          structuredClone(view),
        ]),
      )
    : undefined;
}

export function pinnedFilterKey(view: Pick<TableQueryView, 'predicates' | 'search'>): string {
  return JSON.stringify([view.predicates, view.search ?? null]);
}

export function pinnedFollowSourceIds(page: Page, mainId: string): string[] {
  const ids = new Set<string>();
  for (const component of flattenPageComponents(page)) {
    if (
      component.type !== 'table' ||
      component.data.main !== mainId ||
      !tablePinnedFollowsFilters(component.props)
    ) {
      continue;
    }
    for (const slot of tablePinnedSlots(component.props)) {
      const sourceId = component.data[slot];
      if (sourceId) {
        ids.add(sourceId);
      }
    }
  }
  return [...ids];
}

export function demandedSourceIds(ctx: OrchestratorSessionContext): Set<string> {
  return activeSourceIds(
    ctx.page,
    ctx.getSelections(),
    buildTableContext(ctx),
    captureTableViews(ctx),
  );
}

export function isSourceGated(ctx: OrchestratorSessionContext, id: string): boolean {
  if (ctx.initialization.pending.has(id)) {
    return true;
  }
  return [...conditionSourceIds(ctx.page, id)].some((key): boolean =>
    nativeSourceFilterIds(ctx.page, key, ctx.hasMembershipCandidates).some((filterId): boolean =>
      ctx.blocked.has(filterId),
    ),
  );
}

export function projectedQuerySources(
  ctx: OrchestratorSessionContext,
): ReturnType<typeof presentationQuerySources> {
  return presentationQuerySources(ctx.page, buildTableContext(ctx), {
    selections: ctx.getSelections(),
    views: captureTableViews(ctx),
  });
}

export function computeProjectionKeys(
  ctx: OrchestratorSessionContext,
): Map<string, string | undefined> {
  return new Map(
    [...projectedQuerySources(ctx)].map(([id, source]): [string, string] => [
      id,
      JSON.stringify({ fields: Object.keys(source.fields), compute: source.compute }),
    ]),
  );
}

type TimeRangeEntry = readonly [string, { readonly from: string; readonly to: string }];

export function buildComputeContext(ctx: OrchestratorSessionContext): {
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

export function isProtectedInitialSource(page: Page, id: string, values: FilterValues): boolean {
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

export function isMutableTableSource(ctx: OrchestratorSessionContext, id: string): boolean {
  if (!ctx.tables.has(id)) {
    return false;
  }
  if (ctx.compiled.limits.has(id) || ctx.compiled.automatic.has(id)) {
    return true;
  }
  return ![...ctx.ids].some((key): boolean =>
    queryResultDependencies(ctx.page.dataSources[key]).includes(id),
  );
}

export function canSetQueryPageSize(page: Page, id: string, value: number): boolean {
  const type = page.dataSources[id]?.source.type;
  return !((type === 'pagedJoin' || type === 'pagedUnion') && value > 1000);
}

export function resolveQuerySortUpdate(
  page: Page,
  id: string,
  value: ReadonlyArray<{ field: string; direction: 'asc' | 'desc' }>,
): Array<{ field: string; direction: 'asc' | 'desc' }> | undefined {
  const source = page.dataSources[id];
  const sortable =
    source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion'
      ? source.source.ordering.sortableFields
      : undefined;
  if (sortable != null && value.some((rule): boolean => !sortable.includes(rule.field))) {
    return undefined;
  }
  const resolved =
    (source?.source.type === 'pagedUnion' ||
      (source?.source.type === 'pagedJoin' && !isPagedJoinQuery(source.source))) &&
    !value.length
      ? source.source.ordering.default
      : value;
  return resolved.map((rule): { field: string; direction: 'asc' | 'desc' } => ({ ...rule }));
}
