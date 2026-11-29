import {
  createSourceProgram,
  createTableUnionProgress,
  initialTableViews,
  remoteHeaderDefaultSources,
} from '@metriccanvas/data-execution/runtime';
import { affectedSourceIds } from '@metriccanvas/page/internal';
import { filterBlockedIds, type FilterValues } from '../filter-state';
import { createTableSession, type TableSession } from '../table/session';
import {
  handleFilterChange,
  reconcileSessionColumns,
  reconcileSessionDemand,
  refetchSources,
} from './execution-cycle';
import {
  captureTableViews,
  computeProjectionKeys,
  demandedSourceIds,
  initialTableView,
  isMutableTableSource,
} from './helpers';
import {
  cancelProgressPublish,
  computeScreenSnapshots,
  initializeSessionSnapshots,
  publishSessionSnapshots,
} from './snapshots';
import type {
  OrchestratorOptions,
  OrchestratorSession,
  OrchestratorSessionContext,
} from './types';

function readInitialFilters(options: OrchestratorOptions): FilterValues {
  let values: FilterValues = options.filters ? new Map() : options.defaults;
  const first = options.filters?.subscribe((next) => {
    values = next;
  });
  first?.();
  return values;
}

function attachTableSessions(ctx: OrchestratorSessionContext): void {
  for (const id of ctx.ids) {
    const source = ctx.page.dataSources[id];
    if (source?.source.type === 'inline') continue;
    ctx.tables.set(
      id,
      createTableSession(
        initialTableView(ctx.page, id, ctx.compiled.limits.get(id), ctx.initialization.views),
        () => refetchSources(ctx, new Set([id])),
        (view, field, previous) => ctx.program.prepareView(id, ctx.values, view, field, previous),
        ctx.initialization.defaults.get(id),
      ),
    );
  }
}

function syncSessionPresentation(ctx: OrchestratorSessionContext): void {
  const changed = new Set([...reconcileSessionColumns(ctx), ...reconcileSessionDemand(ctx)]);
  if (changed.size) refetchSources(ctx, changed);
  else publishSessionSnapshots(ctx);
}

function activateSessionDemand(ctx: OrchestratorSessionContext): void {
  const loading = [...demandedSourceIds(ctx)].filter(
    (id) => ctx.raw.get(id)?.status === 'loading' && !ctx.requests.has(id),
  );
  refetchSources(ctx, new Set(loading), true);
}

function disposeSession(ctx: OrchestratorSessionContext): void {
  ctx.disposed = true;
  cancelProgressPublish(ctx);
  ctx.unsubscribe?.();
  for (const table of ctx.tables.values()) table.dispose();
  for (const controller of ctx.requests.values()) controller.abort();
  ctx.program.dispose();
}

export function startOrchestratorSession(options: OrchestratorOptions): OrchestratorSession {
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
  const ctx: OrchestratorSessionContext = {
    page: options.page,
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
    progressTimer: undefined,
    program: createSourceProgram(options.page, {
      gateway: options.gateway,
      diagnostics: options.diagnostics,
      ...options.timeContext,
    }),
    tables: new Map<string, TableSession>(),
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
    factKey: undefined,
    primed: false,
  };

  attachTableSessions(ctx);
  reconcileSessionColumns(ctx);
  ctx.presentationIds = demandedSourceIds(ctx);
  ctx.projectedKeys = computeProjectionKeys(ctx);
  initializeSessionSnapshots(ctx);
  ctx.snapshots = computeScreenSnapshots(ctx);
  ctx.factKey = JSON.stringify(ctx.timeContext.displayInputs?.());
  ctx.unsubscribe = ctx.filters?.subscribe((next) => handleFilterChange(ctx, next));
  const initialLoading = [...demandedSourceIds(ctx)].filter(
    (id) => !ctx.matched.has(id) && ctx.raw.get(id)?.status === 'loading',
  );
  refetchSources(ctx, new Set(initialLoading), true);

  return {
    syncPresentation: () => syncSessionPresentation(ctx),
    activate: () => activateSessionDemand(ctx),
    refresh: (id: string) => {
      ctx.program.retryPreparation(id, ctx.values);
      refetchSources(ctx, new Set([id]));
    },
    program: ctx.program,
    tables: ctx.tables,
    views: () => captureTableViews(ctx),
    year: ctx.year,
    current: () => ctx.snapshots,
    raw: () => new Map(ctx.raw),
    progress: () => new Map(ctx.progress),
    screen: (id: string) => ctx.progress.get(id),
    queries: () =>
      ctx.program.captureQueries(ctx.values, captureTableViews(ctx), ctx.raw, ctx.getSelections()),
    mutable: (id: string) => isMutableTableSource(ctx, id),
    pageSize: (id: string) =>
      ctx.compiled.limits.has(id) ? ctx.tables.get(id)?.snapshot().pageSize : undefined,
    dispose: () => disposeSession(ctx),
  };
}
