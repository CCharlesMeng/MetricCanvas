import {
  createSourceProgram,
  createTableUnionProgress,
  defaultSourceView,
  initialTableViews,
  type ScreenProgress,
  remoteHeaderDefaultSources,
} from '@metriccanvas/data-execution/runtime';
import {
  type DataSnapshot,
  type EffectiveQuery,
  affectedSourceIds,
  queryResultDependencies,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { attachInspector } from '../inspection/session';
import { filterBlockedIds, type FilterValues } from '../filter-state';
import { pinnedFilterKey, pinnedFollowSourceIds } from '../table/filter-reset-policy';
import { initialTableView } from '../table/presentation-session';
import { createTableSession, type TableSession } from '../table/table-session';
import {
  handleFilterChange,
  reconcileSessionColumns,
  reconcileSessionDemand,
  refetchSources,
} from './execution-cycle';
import {
  captureLocalTableViews,
  captureTableViews,
  computeProjectionKeys,
  demandedSourceIds,
} from './helpers';
import {
  cancelProgressPublish,
  computeScreenSnapshots,
  initializeSessionSnapshots,
  publishSessionSnapshots,
} from './snapshots';
import type { OrchestratorOptions, OrchestratorSession, OrchestratorSessionContext } from './types';

function readInitialFilters(options: OrchestratorOptions): FilterValues {
  let values: FilterValues = options.filters ? new Map() : options.defaults;
  const first = options.filters?.subscribe((next): void => {
    values = next;
  });
  first?.();
  return values;
}

function isMutableTableSource(ctx: OrchestratorSessionContext, id: string): boolean {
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

function attachTableSessions(ctx: OrchestratorSessionContext): void {
  for (const id of ctx.ids) {
    const source = ctx.page.dataSources[id];
    if (source?.source.type === 'inline') {
      continue;
    }
    ctx.tables.set(
      id,
      createTableSession(
        initialTableView(ctx.page, id, ctx.initialization.views, ctx.compiled.limits.get(id)),
        (nextView, previousView): void => {
          const targets = new Set([id]);
          if (pinnedFilterKey(nextView) !== pinnedFilterKey(previousView)) {
            for (const pinnedId of pinnedFollowSourceIds(ctx.page, id)) {
              targets.add(pinnedId);
            }
          }
          refetchSources(ctx, targets);
        },
        (view, field, previous): TableQueryView =>
          ctx.program.prepareView(id, ctx.values, view, field, previous),
        ctx.initialization.defaults.get(id),
      ),
    );
  }
}

function syncLocalTableView(
  ctx: OrchestratorSessionContext,
  id: string,
  view: TableQueryView,
): void {
  const previous = ctx.localTableViews.get(id) ?? defaultSourceView(ctx.page, id);
  const next = structuredClone(view);
  ctx.localTableViews.set(id, next);
  if (pinnedFilterKey(previous) === pinnedFilterKey(next)) {
    return;
  }
  const pinnedIds = pinnedFollowSourceIds(ctx.page, id);
  if (pinnedIds.length > 0) {
    refetchSources(ctx, new Set(pinnedIds));
  }
}

function syncSessionPresentation(ctx: OrchestratorSessionContext): void {
  const changed = new Set([...reconcileSessionColumns(ctx), ...reconcileSessionDemand(ctx)]);
  if (changed.size > 0) {
    refetchSources(ctx, changed);
  } else {
    publishSessionSnapshots(ctx);
  }
}

function activateSessionDemand(ctx: OrchestratorSessionContext): void {
  const loading = [...demandedSourceIds(ctx)].filter(
    (id): boolean => ctx.raw.get(id)?.status === 'loading' && !ctx.requests.has(id),
  );
  refetchSources(ctx, new Set(loading), true, false, 'activation');
}

function disposeSession(ctx: OrchestratorSessionContext): void {
  ctx.disposed = true;
  ctx.inspector?.dispose();
  cancelProgressPublish(ctx);
  ctx.unsubscribe?.();
  for (const table of ctx.tables.values()) {
    table.dispose();
  }
  for (const controller of ctx.requests.values()) {
    controller.abort();
  }
  ctx.program.dispose();
}

function createSessionContext(options: OrchestratorOptions): OrchestratorSessionContext {
  const values = readInitialFilters(options);
  const initialTableContext = {
    declarations: options.page.filters ?? [],
    filters: values,
    displaySnapshot: options.timeContext.displayInputs?.(),
    filterRevision: options.timeContext.filterRevision?.(),
  };
  const initialization = initialTableViews(
    options.page,
    initialTableContext,
    options.initialViews,
    options.compiled.limits,
  );
  return {
    page: options.page,
    inspector: attachInspector(
      options.page,
      options.timeContext.dataInspector,
      options.diagnostics?.pageRevisionId,
    ),
    filters: options.filters,
    execution: options.execution,
    timeContext: options.timeContext,
    initialViews: options.initialViews,
    hasMembershipCandidates: options.hasMembershipCandidates,
    ids: options.ids,
    compiled: options.compiled,
    subscribers: options.subscribers,
    getSelections: options.getSelections,
    unionProgress: createTableUnionProgress(options.page),
    progress: new Map(),
    program: createSourceProgram(options.page, {
      gateway: options.gateway,
      diagnostics: options.diagnostics,
      ...options.timeContext,
    }),
    tables: new Map<string, TableSession>(),
    localTableViews: new Map<string, TableQueryView>(),
    values,
    initialization,
    unsafeReceipts: affectedSourceIds(
      options.page.dataSources,
      remoteHeaderDefaultSources(options.page),
    ),
    blocked: new Set(filterBlockedIds(options.filters)),
    disposed: false,
    raw: new Map(),
    snapshots: new Map(),
    year: new Date().getFullYear(),
    requests: new Map(),
    tokens: new Map(),
    matched: new Set(),
    pendingInitial: new Map(),
    presentationIds: new Set(),
    projectedKeys: new Map(),
    resumed: new Set(),
    primed: false,
  };
}

function replaceSessionInspector(
  ctx: OrchestratorSessionContext,
  next?: OrchestratorOptions['timeContext']['dataInspector'],
  revisionId?: string,
): void {
  ctx.inspector?.dispose();
  ctx.inspector = attachInspector(ctx.page, next, revisionId);
  if (!ctx.inspector) {
    return;
  }
  ctx.inspector.bind(ctx.program);
  const demanded = demandedSourceIds(ctx);
  for (const [id, snapshot] of ctx.snapshots) {
    ctx.inspector.accept(id, snapshot, demanded.has(id), false, ctx.raw.get(id));
  }
  ctx.inspector.changed();
}

function refreshSessionSource(ctx: OrchestratorSessionContext, id: string): void {
  const targets = new Set([id, ...pinnedFollowSourceIds(ctx.page, id)]);
  for (const target of targets) {
    ctx.resumed.add(target);
    ctx.program.retryPreparation(target, ctx.values);
  }
  refetchSources(ctx, targets, false, false, 'refresh');
}

function refreshAllSessionSources(ctx: OrchestratorSessionContext): void {
  const queryIds = [...demandedSourceIds(ctx)].filter(
    (id): boolean => ctx.page.dataSources[id]?.source.type !== 'inline',
  );
  if (!queryIds.length) {
    return;
  }
  const targets = new Set<string>();
  for (const id of queryIds) {
    targets.add(id);
    for (const pinnedId of pinnedFollowSourceIds(ctx.page, id)) {
      targets.add(pinnedId);
    }
  }
  for (const target of targets) {
    ctx.resumed.add(target);
    ctx.program.retryPreparation(target, ctx.values);
  }
  refetchSources(ctx, targets, false, false, 'refresh');
}

export function startOrchestratorSession(options: OrchestratorOptions): OrchestratorSession {
  let reader = options.timeContext.dataInspector;
  const ctx = createSessionContext(options);

  ctx.inspector?.bind(ctx.program);
  attachTableSessions(ctx);
  reconcileSessionColumns(ctx);
  ctx.presentationIds = demandedSourceIds(ctx);
  ctx.projectedKeys = computeProjectionKeys(ctx);
  initializeSessionSnapshots(ctx);
  ctx.snapshots = computeScreenSnapshots(ctx);
  ctx.factKey = JSON.stringify(ctx.timeContext.displayInputs?.());
  ctx.unsubscribe = ctx.filters?.subscribe((next): void => handleFilterChange(ctx, next));
  const initialLoading = [...demandedSourceIds(ctx)].filter(
    (id): boolean => !ctx.matched.has(id) && ctx.raw.get(id)?.status === 'loading',
  );
  refetchSources(ctx, new Set(initialLoading), true, false, 'initialRead');

  return {
    setDataInspector(next): void {
      if (reader === next || ctx.disposed) {
        return;
      }
      reader = next;
      replaceSessionInspector(ctx, next, options.diagnostics?.pageRevisionId);
    },
    syncPresentation: (): void => syncSessionPresentation(ctx),
    activate: (): void => activateSessionDemand(ctx),
    refresh: (id: string): void => refreshSessionSource(ctx, id),
    refreshAll: (): void => refreshAllSessionSources(ctx),
    syncLocalTableView: (id: string, view: TableQueryView): void =>
      syncLocalTableView(ctx, id, view),
    program: ctx.program,
    tables: ctx.tables,
    views: (): Map<string, TableQueryView> => captureTableViews(ctx),
    year: ctx.year,
    current: (): Map<string, DataSnapshot> => ctx.snapshots,
    raw: (): Map<string, DataSnapshot> => new Map(ctx.raw),
    progress: (): Map<string, ScreenProgress> => new Map(ctx.progress),
    screen: (id: string): ScreenProgress | undefined => ctx.progress.get(id),
    queries: (): ReadonlyMap<string, EffectiveQuery> =>
      ctx.program.captureQueries(
        ctx.values,
        captureTableViews(ctx),
        ctx.raw,
        ctx.getSelections(),
        captureLocalTableViews(ctx),
      ),
    mutable: (id: string): boolean => isMutableTableSource(ctx, id),
    pageSize: (id: string): number | undefined =>
      ctx.compiled.limits.has(id) ? ctx.tables.get(id)?.snapshot().pageSize : undefined,
    dispose: (): void => disposeSession(ctx),
  };
}
