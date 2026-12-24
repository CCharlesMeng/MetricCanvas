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
  filters?.configurePage?.(page);
  let selections = initialTabs;
  const subscribers = new Set<(value: PageDataSnapshots) => void>();
  const options: OrchestratorOptions = {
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
    subscribers,
    getSelections: (): Readonly<Record<string, string>> => selections,
  };
  let active: OrchestratorSession | undefined;

  return {
    setDataInspector(reader): void {
      options.timeContext = { ...options.timeContext, dataInspector: reader };
      active?.setDataInspector(reader);
    },
    captureProgress: (): Map<string, ScreenProgress> => active?.progress() ?? new Map(),
    getScreenProgress: (id: string): ScreenProgress | undefined => active?.screen(id),
    syncPresentation(): void {
      active?.syncPresentation();
    },
    setActiveTabs(next): void {
      selections = next;
      active?.activate();
    },
    subscribe(run): () => void {
      subscribers.add(run);
      active ??= startOrchestratorSession(options);
      notifySnapshotSubscriber(run, active.current());
      let subscribed = true;
      return (): void => {
        if (!subscribed) {
          return;
        }
        subscribed = false;
        subscribers.delete(run);
        if (subscribers.size > 0) {
          return;
        }
        // Aborting a gateway request may synchronously subscribe to this stream again.
        const previous = active;
        active = undefined;
        previous?.dispose();
      };
    },
    captureRawSnapshots: (): Map<string, DataSnapshot> => active?.raw() ?? new Map(),
    captureQueries: (): ReadonlyMap<string, EffectiveQuery> => active?.queries() ?? new Map(),
    captureViews: (): Map<string, TableQueryView> => active?.views() ?? new Map(),
    captureComputeYear: (): number => active?.year ?? new Date().getFullYear(),
    getSourceProgram: (): SourceProgram | undefined => active?.program,
    getQueryView: (id): TableQueryView | undefined => active?.tables.get(id)?.snapshot(),
    getQueryPageSize: (id): number | undefined => active?.pageSize(id),
    refreshQuery(id): void {
      if (active?.tables.has(id)) {
        active.refresh(id);
      }
    },
    refreshAllQueries(): void {
      active?.refreshAll();
    },
    setQueryPage(id, value): void {
      if (active?.pageSize(id)) {
        active.tables.get(id)?.setPage(value);
      }
    },
    setQueryPageSize(id, value): void {
      if (!canSetQueryPageSize(page, id, value)) {
        return;
      }
      if (active?.pageSize(id)) {
        active.tables.get(id)?.setPageSize(value);
      }
    },
    setQuerySort(id, value): void {
      const nextSort = resolveQuerySortUpdate(page, id, value);
      if (!nextSort) {
        return;
      }
      if (active?.mutable(id)) {
        active.tables.get(id)?.setSort(nextSort);
      }
    },
    setQueryHeaderFilters(id, value, field): void {
      if (active?.mutable(id)) {
        active.tables.get(id)?.setHeaders(value, field);
      }
    },
    setQuerySearch(id, value): void {
      active?.tables
        .get(id)
        ?.setSearch({ ...value, fields: [...value.fields], query: value.query });
    },
    resetQueryDefault(id, view): void {
      if (active?.tables.get(id)?.resetDefault(view)) {
        active.refresh(id);
      }
    },
    syncLocalTableView(id, view): void {
      active?.syncLocalTableView(id, view);
    },
  };
}
