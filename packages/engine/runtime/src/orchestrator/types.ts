import type {
  compileSources,
  createSourceProgram,
  createTableUnionProgress,
  initialTableViews,
  QueryHeaderFilters,
  ScreenProgress,
  SourceCandidateSession,
} from '@metriccanvas/data-execution/runtime';
import type {
  DataSnapshot,
  DisplayInputsSnapshot,
  EffectiveQuery,
  Page,
  TabSelections,
  TableQueryView,
} from '@metriccanvas/page/internal';
import type { ExecutionBootstrap } from '../execution';
import type { FilterState, FilterValues } from '../filter-state';
import type { DataGateway, QueryDiagnosticContext } from '../ports';
import type { TableSession } from '../table/table-session';

export type PageDataSnapshots = ReadonlyMap<string, DataSnapshot>;
export interface Subscribable<T> {
  subscribe: (run: (value: T) => void) => () => void;
}
export type { QueryHeaderFilters };

export interface PageSnapshotStream extends Subscribable<PageDataSnapshots> {
  setDataInspector?: (reader?: OrchestrateTimeContext['dataInspector']) => void;
  captureProgress?: () => ReadonlyMap<string, ScreenProgress>;
  getScreenProgress?: (sourceId: string) => ScreenProgress | undefined;
  syncPresentation?: () => void;
  setActiveTabs: (selections: TabSelections) => void;
  captureRawSnapshots: () => ReadonlyMap<string, DataSnapshot>;
  captureQueries: () => ReadonlyMap<string, EffectiveQuery>;
  captureViews: () => ReadonlyMap<string, TableQueryView>;
  captureComputeYear: () => number;
  getQueryView: (dataSourceId: string) => TableQueryView | undefined;
  getQueryPageSize: (dataSourceId: string) => number | undefined;
  getSourceProgram: () => ReturnType<typeof createSourceProgram> | undefined;
  refreshQuery: (dataSourceId: string) => void;
  refreshAllQueries?: () => void;
  setQueryPage: (dataSourceId: string, pageIndex: number) => void;
  setQueryPageSize: (dataSourceId: string, pageSize: number) => void;
  setQuerySort: (
    dataSourceId: string,
    sort: ReadonlyArray<{ field: string; direction: 'asc' | 'desc' }>,
  ) => void;
  setQueryHeaderFilters: (dataSourceId: string, filters: QueryHeaderFilters, field?: string) => void;
  setQuerySearch: (
    dataSourceId: string,
    search: { fields: readonly string[]; query: string; match?: 'equals'; data?: string },
  ) => void;
  resetQueryDefault?: (dataSourceId: string, view: TableQueryView) => void;
  syncLocalTableView?: (dataSourceId: string, view: TableQueryView) => void;
}

export interface OrchestrateTimeContext {
  dataInspector?: import('../inspection/model').DataInspector;
  displayInputs?: () => DisplayInputsSnapshot | undefined;
  filterRevision?: () => number;
  now?: Date;
  clock?: () => Date;
  getLocale?: () => string | undefined;
  candidateSession?: SourceCandidateSession;
}

export type OrchestrateExecutionBootstrap = Pick<
  ExecutionBootstrap,
  'filters' | 'snapshots' | 'sourceKeys'
>;

export type OrchestrateDiagnostics = Pick<QueryDiagnosticContext, 'pageRevisionId'>;

export interface OrchestratorOptions {
  page: Page;
  gateway: DataGateway;
  filters?: FilterState;
  diagnostics?: OrchestrateDiagnostics;
  execution?: OrchestrateExecutionBootstrap;
  timeContext: OrchestrateTimeContext;
  initialViews: ReadonlyMap<string, TableQueryView>;
  hasMembershipCandidates: boolean;
  ids: ReadonlySet<string>;
  compiled: ReturnType<typeof compileSources>;
  defaults: FilterValues;
  subscribers: Set<(value: PageDataSnapshots) => void>;
  getSelections: () => TabSelections;
}

export interface OrchestratorSessionContext {
  inspector?: ReturnType<typeof import('../inspection/session').attachInspector>;
  page: Page;
  filters?: FilterState;
  execution?: OrchestrateExecutionBootstrap;
  timeContext: OrchestrateTimeContext;
  initialViews: ReadonlyMap<string, TableQueryView>;
  hasMembershipCandidates: boolean;
  ids: ReadonlySet<string>;
  compiled: ReturnType<typeof compileSources>;
  subscribers: Set<(value: PageDataSnapshots) => void>;
  getSelections: () => TabSelections;
  unionProgress: ReturnType<typeof createTableUnionProgress>;
  progress: Map<string, ScreenProgress>;
  progressTimer?: ReturnType<typeof setTimeout>;
  program: ReturnType<typeof createSourceProgram>;
  tables: Map<string, TableSession>;
  localTableViews: Map<string, TableQueryView>;
  values: FilterValues;
  initialization: ReturnType<typeof initialTableViews>;
  unsafeReceipts: Set<string>;
  blocked: Set<string>;
  disposed: boolean;
  raw: Map<string, DataSnapshot>;
  snapshots: Map<string, DataSnapshot>;
  year: number;
  requests: Map<string, AbortController>;
  tokens: Map<string, number>;
  matched: Set<string>;
  pendingInitial: Map<string, DataSnapshot>;
  presentationIds: Set<string>;
  projectedKeys: Map<string, string | undefined>;
  resumed: Set<string>;
  factKey?: string;
  primed: boolean;
  unsubscribe?: () => void;
}

export interface OrchestratorSession {
  setDataInspector: (reader?: OrchestrateTimeContext['dataInspector']) => void;
  program: ReturnType<typeof createSourceProgram>;
  tables: Map<string, TableSession>;
  year: number;
  syncPresentation: () => void;
  activate: () => void;
  refresh: (id: string) => void;
  refreshAll: () => void;
  syncLocalTableView: (id: string, view: TableQueryView) => void;
  views: () => Map<string, TableQueryView>;
  current: () => PageDataSnapshots;
  raw: () => Map<string, DataSnapshot>;
  progress: () => Map<string, ScreenProgress>;
  screen: (id: string) => ScreenProgress | undefined;
  queries: () => ReadonlyMap<string, EffectiveQuery>;
  mutable: (id: string) => boolean;
  pageSize: (id: string) => number | undefined;
  dispose: () => void;
}
