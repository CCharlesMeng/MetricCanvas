import {
  compileSources,
  type ScreenProgress,
  type SourceProgram,
  supportsMembershipCandidates,
  visibleSourceIds,
} from '@metriccanvas/data-execution/runtime';
import type {
  DataSnapshot,
  EffectiveQuery,
  Page,
  TabSelections,
  TableQueryView,
} from '@metriccanvas/page/internal';
import { type FilterState, initialFilterValues } from './filter-state';
import { startOrchestratorSession } from './orchestrator/orchestrator-session';
import { notifySnapshotSubscriber } from './orchestrator/snapshots';
import { canSetQueryPageSize, resolveQuerySortUpdate } from './table/presentation-session';
import type {
  OrchestrateDiagnostics,
  OrchestrateExecutionBootstrap,
  OrchestrateTimeContext,
  OrchestratorOptions,
  OrchestratorSession,
  PageDataSnapshots,
  PageSnapshotStream,
  QueryHeaderFilters,
  Subscribable,
} from './orchestrator/types';
import type { DataGateway } from './ports';

export type { PageDataSnapshots, PageSnapshotStream, QueryHeaderFilters, Subscribable };

class OrchestratorStream implements PageSnapshotStream {
  private readonly subscribers = new Set<(value: PageDataSnapshots) => void>();
  private readonly options: OrchestratorOptions;
  private selections: TabSelections;
  private active?: OrchestratorSession;

  constructor(
    private readonly page: Page,
    gateway: DataGateway,
    filters?: FilterState,
    diagnostics?: OrchestrateDiagnostics,
    execution?: OrchestrateExecutionBootstrap,
    timeContext: OrchestrateTimeContext = {},
    initialTabs: TabSelections = {},
    initialViews: ReadonlyMap<string, TableQueryView> = new Map(),
  ) {
    filters?.configurePage?.(page);
    this.selections = initialTabs;
    this.options = {
      page,
      gateway,
      filters,
      diagnostics,
      execution,
      timeContext,
      initialViews,
      hasMembershipCandidates: supportsMembershipCandidates(gateway),
      ids: visibleSourceIds(page),
      compiled: compileSources(page),
      defaults: filters
        ? new Map()
        : initialFilterValues(
            page.filters ?? [],
            timeContext.now ?? timeContext.clock?.() ?? new Date(),
            timeContext.displayInputs?.(),
            timeContext.filterRevision?.(),
          ),
      subscribers: this.subscribers,
      getSelections: (): Readonly<Record<string, string>> => this.selections,
    };
  }

  setDataInspector(reader?: OrchestrateTimeContext['dataInspector']): void {
    this.options.timeContext = { ...this.options.timeContext, dataInspector: reader };
    this.active?.setDataInspector(reader);
  }

  captureProgress(): Map<string, ScreenProgress> {
    return this.active?.progress() ?? new Map();
  }

  getScreenProgress(id: string): ScreenProgress | undefined {
    return this.active?.screen(id);
  }

  syncPresentation(): void {
    this.active?.syncPresentation();
  }

  setActiveTabs(next: TabSelections): void {
    this.selections = next;
    this.active?.activate();
  }

  subscribe(run: (value: PageDataSnapshots) => void): () => void {
    this.subscribers.add(run);
    this.active ??= startOrchestratorSession(this.options);
    notifySnapshotSubscriber(run, this.active.current());
    let subscribed = true;
    return (): void => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      this.subscribers.delete(run);
      if (this.subscribers.size > 0) {
        return;
      }
      // Aborting a gateway request may synchronously subscribe to this stream again.
      const previous = this.active;
      this.active = undefined;
      previous?.dispose();
    };
  }

  captureRawSnapshots(): Map<string, DataSnapshot> {
    return this.active?.raw() ?? new Map();
  }

  captureQueries(): ReadonlyMap<string, EffectiveQuery> {
    return this.active?.queries() ?? new Map();
  }

  captureViews(): Map<string, TableQueryView> {
    return this.active?.views() ?? new Map();
  }

  captureComputeYear(): number {
    return this.active?.year ?? new Date().getFullYear();
  }

  getSourceProgram(): SourceProgram | undefined {
    return this.active?.program;
  }

  getQueryView(id: string): TableQueryView | undefined {
    return this.active?.tables.get(id)?.snapshot();
  }

  getQueryPageSize(id: string): number | undefined {
    return this.active?.pageSize(id);
  }

  refreshQuery(id: string): void {
    if (this.active?.tables.has(id)) {
      this.active.refresh(id);
    }
  }

  refreshAllQueries(): void {
    this.active?.refreshAll();
  }

  setQueryPage(id: string, value: number): void {
    if (this.active?.pageSize(id)) {
      this.active.tables.get(id)?.setPage(value);
    }
  }

  setQueryPageSize(id: string, value: number): void {
    if (!canSetQueryPageSize(this.page, id, value)) {
      return;
    }
    if (this.active?.pageSize(id)) {
      this.active.tables.get(id)?.setPageSize(value);
    }
  }

  setQuerySort(id: string, value: Parameters<PageSnapshotStream['setQuerySort']>[1]): void {
    const nextSort = resolveQuerySortUpdate(this.page, id, value);
    if (!nextSort) {
      return;
    }
    if (this.active?.mutable(id)) {
      this.active.tables.get(id)?.setSort(nextSort);
    }
  }

  setQueryHeaderFilters(id: string, value: QueryHeaderFilters, field?: string): void {
    if (this.active?.mutable(id)) {
      this.active.tables.get(id)?.setHeaders(value, field);
    }
  }

  setQuerySearch(id: string, value: Parameters<PageSnapshotStream['setQuerySearch']>[1]): void {
    this.active?.tables
      .get(id)
      ?.setSearch({ ...value, fields: [...value.fields], query: value.query });
  }

  resetQueryDefault(id: string, view?: TableQueryView): void {
    if (this.active?.tables.get(id)?.resetDefault(view)) {
      this.active.refresh(id);
    }
  }

  syncLocalTableView(id: string, view: TableQueryView): void {
    this.active?.syncLocalTableView(id, view);
  }
}

export function orchestrate(
  page: Page,
  gateway: DataGateway,
  filters?: FilterState,
  diagnostics?: OrchestrateDiagnostics,
  execution?: OrchestrateExecutionBootstrap,
  timeContext: OrchestrateTimeContext = {},
  initialTabs: TabSelections = {},
  initialViews: ReadonlyMap<string, TableQueryView> = new Map(),
): PageSnapshotStream {
  const stream = new OrchestratorStream(
    page,
    gateway,
    filters,
    diagnostics,
    execution,
    timeContext,
    initialTabs,
    initialViews,
  );
  return {
    setDataInspector: (reader): void => stream.setDataInspector(reader),
    captureProgress: (): Map<string, ScreenProgress> => stream.captureProgress(),
    getScreenProgress: (id): ScreenProgress | undefined => stream.getScreenProgress(id),
    syncPresentation: (): void => stream.syncPresentation(),
    setActiveTabs: (next): void => stream.setActiveTabs(next),
    subscribe: (run): (() => void) => stream.subscribe(run),
    captureRawSnapshots: (): Map<string, DataSnapshot> => stream.captureRawSnapshots(),
    captureQueries: (): ReadonlyMap<string, EffectiveQuery> => stream.captureQueries(),
    captureViews: (): Map<string, TableQueryView> => stream.captureViews(),
    captureComputeYear: (): number => stream.captureComputeYear(),
    getSourceProgram: (): SourceProgram | undefined => stream.getSourceProgram(),
    getQueryView: (id): TableQueryView | undefined => stream.getQueryView(id),
    getQueryPageSize: (id): number | undefined => stream.getQueryPageSize(id),
    refreshQuery: (id): void => stream.refreshQuery(id),
    refreshAllQueries: (): void => stream.refreshAllQueries(),
    setQueryPage: (id, value): void => stream.setQueryPage(id, value),
    setQueryPageSize: (id, value): void => stream.setQueryPageSize(id, value),
    setQuerySort: (id, value): void => stream.setQuerySort(id, value),
    setQueryHeaderFilters: (id, value, field): void =>
      stream.setQueryHeaderFilters(id, value, field),
    setQuerySearch: (id, value): void => stream.setQuerySearch(id, value),
    resetQueryDefault: (id, view): void => stream.resetQueryDefault(id, view),
    syncLocalTableView: (id, view): void => stream.syncLocalTableView(id, view),
  };
}
