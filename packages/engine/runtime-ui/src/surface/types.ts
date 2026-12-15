import type { Page, TypedError } from '@metriccanvas/page';
import type {
  Component,
  DataSnapshot,
  dataSourceMode,
  derivePageCapabilities,
  FilterDeclaration,
  OpenDetailAction,
  PeriodMode,
  Row,
  TableHeaderFilters,
} from '@metriccanvas/page/internal';
import type {
  createFilterState,
  DimensionValuesSnapshots,
  DisplaySnapshot,
  FilterValues,
  NavigationInputContract,
  PageDataSnapshots,
  PageParamValues,
  RuntimeDataGateway,
} from '../../../runtime/src';
import type { compilePresentation } from '../../../runtime/src/internal';
import type { TableViewState } from '../../../widgets/src/internal';
import type { RuntimeSurfaceProps } from '../composition-types';
import type { ExportTaskState } from '../export/task-lifecycle';
import type { PendingPeriodChoice } from '../filters/pending-period-mode';
import type { regionMapSelection } from '../region-map';
import type { ReportExportContext } from '../report-export/report-export-context';
import {
  configurationError,
  isDataGateway,
  type RuntimeConfigurationError,
  type RuntimeViewEvent,
} from '../types';

export type PageCapabilities = ReturnType<typeof derivePageCapabilities>;
export type ComponentSnapshots = ReadonlyMap<string, DataSnapshot>;
export type PresentationResult = ReturnType<ReturnType<typeof compilePresentation>['evaluate']>;
export type RuntimeFilterState = ReturnType<typeof createFilterState>;
export type SurfaceRegionMapSelection = ReturnType<typeof regionMapSelection>;

export type PageState =
  | { phase: 'auth-required' }
  | { phase: 'loading' }
  | { phase: 'invalid'; errors: TypedError[] }
  | { phase: 'version-error'; error: Extract<RuntimeViewEvent, { type: 'version-error' }> }
  | { phase: 'configuration-error'; error: RuntimeConfigurationError }
  | { phase: 'input-invalid'; message: string }
  | { phase: 'ready'; page: Page; capabilities: PageCapabilities };

export type SessionInput = Pick<
  RuntimeSurfaceProps,
  'document' | 'dataGateway' | 'pageRevisionId' | 'execution'
> & {
  initialSearch: string;
};

export interface OpenDetailState {
  surface: 'modal' | 'drawer';
  title: string;
  items?: Array<{ label: string; value: string }>;
  view?: NonNullable<Page['detailViews']>[number];
  page?: Page;
  error?: string;
}

export interface DetailOrigin {
  component: Component;
  row: Row;
  action: OpenDetailAction;
}

export interface DetailModalSnapshot {
  openDetail: OpenDetailState | undefined;
  detailSnapshots: PageDataSnapshots;
  detailFilters: FilterValues;
  detailOrigin: DetailOrigin | undefined;
  detailGeneration: number;
}

export interface SurfaceExportSnapshot {
  tableExportStates: Record<string, ExportTaskState>;
  reportExportMessage: string;
  reportExportError: string | undefined;
  reportExportActive: ReportExportContext['active'];
}

export interface UrlSyncSnapshot {
  navigationMessage: string;
  targetInputs: ReadonlyMap<string, NavigationInputContract>;
}

export interface IocNavigationSnapshot {
  regionURLIssue: string;
}

export interface SurfaceLifecycleSnapshot {
  pageState: PageState;
  initializing: boolean;
  snapshots: PageDataSnapshots;
  blockedFilters: string[];
  confirmationFilters: string[];
  preparingFilters: string[];
  initialPeriodModes: ReadonlyMap<string, PeriodMode>;
  chosenPendingPeriods: ReadonlyMap<string, PendingPeriodChoice>;
  filterValues: FilterValues;
  pageParams: PageParamValues;
  sourceSnapshot: DisplaySnapshot | undefined;
  filterRevision: number;
  initialTabs: ReadonlyMap<string, string>;
  tabSelections: Record<string, string>;
  dimensionCandidates: DimensionValuesSnapshots;
  tableViews: Record<string, TableViewState>;
  tablePageSizes: Record<string, number>;
  appliedTableHeaderFilters: Record<string, TableHeaderFilters>;
  tableRevision: number;
  selectedGroup: string | undefined;
  declarations: FilterDeclaration[];
  candidateClock: Date;
  resolvedFinalizationDates: ReadonlyMap<string, string> | undefined;
  fetchMetricDefinitions: RuntimeDataGateway['fetchMetricDefinitions'];
}

export interface TimeContextSnapshot {
  snapshot: DisplaySnapshot | undefined;
  revision: number;
  pending: string[];
  periodModes: ReadonlyMap<string, PeriodMode>;
  initializing: boolean;
  finalizationDates: ReadonlyMap<string, string> | undefined;
}

// inline 页面不访问数据网关;候选值能力缺席即不可用,不需要抛错桩。
export const inlineGateway: RuntimeDataGateway = {
  async fetchData(): Promise<never> {
    throw new Error('inline 页面不应访问数据网关');
  },
};

export function configurationIssue(
  mode: ReturnType<typeof dataSourceMode>,
  gatewayValue: unknown,
): RuntimeConfigurationError | null {
  if (gatewayValue !== undefined && !isDataGateway(gatewayValue)) {
    return configurationError(
      'DATA_GATEWAY_INVALID',
      '数据网关必须实现 fetchData；候选值和指标定义端口可选，声明时必须为函数。',
    );
  }
  if (mode === 'inline') {
    return null;
  }
  if (gatewayValue === undefined) {
    return configurationError('DATA_GATEWAY_REQUIRED', `${mode} 页面必须提供数据网关。`);
  }
  return null;
}

export const DATA_LIFECYCLE_KEYS: ReadonlyArray<keyof SurfaceLifecycleSnapshot> = [
  'snapshots',
  'tableViews',
  'tablePageSizes',
  'appliedTableHeaderFilters',
  'tableRevision',
];

export const FILTER_LIFECYCLE_KEYS: ReadonlyArray<keyof SurfaceLifecycleSnapshot> = [
  'blockedFilters',
  'confirmationFilters',
  'preparingFilters',
  'initialPeriodModes',
  'chosenPendingPeriods',
  'filterValues',
  'pageParams',
  'filterRevision',
  'dimensionCandidates',
  'declarations',
  'candidateClock',
  'resolvedFinalizationDates',
];

export const NAV_LIFECYCLE_KEYS: ReadonlyArray<keyof SurfaceLifecycleSnapshot> = [
  'initialTabs',
  'tabSelections',
  'selectedGroup',
  'fetchMetricDefinitions',
];

export function patchTouches(
  patch: Partial<SurfaceLifecycleSnapshot>,
  keys: ReadonlyArray<keyof SurfaceLifecycleSnapshot>,
): boolean {
  return keys.some((key): boolean => key in patch);
}

export interface LifecycleSignalGetters {
  getPageState: () => PageState;
  getInitializing: () => boolean;
  getSourceSnapshot: () => DisplaySnapshot | undefined;
  getDataSlice: () => SurfaceLifecycleSnapshot;
  getFilterSlice: () => SurfaceLifecycleSnapshot;
  getNavSlice: () => SurfaceLifecycleSnapshot;
}

export function createLifecycleView(signals: LifecycleSignalGetters): SurfaceLifecycleSnapshot {
  return {
    get pageState(): PageState {
      return signals.getPageState();
    },
    get initializing(): boolean {
      return signals.getInitializing();
    },
    get sourceSnapshot(): DisplaySnapshot | undefined {
      return signals.getSourceSnapshot();
    },
    get snapshots(): PageDataSnapshots {
      return signals.getDataSlice().snapshots;
    },
    get tableViews(): Record<string, TableViewState> {
      return signals.getDataSlice().tableViews;
    },
    get tablePageSizes(): Record<string, number> {
      return signals.getDataSlice().tablePageSizes;
    },
    get appliedTableHeaderFilters(): Record<string, TableHeaderFilters> {
      return signals.getDataSlice().appliedTableHeaderFilters;
    },
    get tableRevision(): number {
      return signals.getDataSlice().tableRevision;
    },
    get blockedFilters(): string[] {
      return signals.getFilterSlice().blockedFilters;
    },
    get confirmationFilters(): string[] {
      return signals.getFilterSlice().confirmationFilters;
    },
    get preparingFilters(): string[] {
      return signals.getFilterSlice().preparingFilters;
    },
    get initialPeriodModes(): ReadonlyMap<string, PeriodMode> {
      return signals.getFilterSlice().initialPeriodModes;
    },
    get chosenPendingPeriods(): ReadonlyMap<string, PendingPeriodChoice> {
      return signals.getFilterSlice().chosenPendingPeriods;
    },
    get filterValues(): FilterValues {
      return signals.getFilterSlice().filterValues;
    },
    get pageParams(): PageParamValues {
      return signals.getFilterSlice().pageParams;
    },
    get filterRevision(): number {
      return signals.getFilterSlice().filterRevision;
    },
    get dimensionCandidates(): DimensionValuesSnapshots {
      return signals.getFilterSlice().dimensionCandidates;
    },
    get declarations(): FilterDeclaration[] {
      return signals.getFilterSlice().declarations;
    },
    get candidateClock(): Date {
      return signals.getFilterSlice().candidateClock;
    },
    get resolvedFinalizationDates(): ReadonlyMap<string, string> | undefined {
      return signals.getFilterSlice().resolvedFinalizationDates;
    },
    get initialTabs(): ReadonlyMap<string, string> {
      return signals.getNavSlice().initialTabs;
    },
    get tabSelections(): Record<string, string> {
      return signals.getNavSlice().tabSelections;
    },
    get selectedGroup(): string | undefined {
      return signals.getNavSlice().selectedGroup;
    },
    get fetchMetricDefinitions(): RuntimeDataGateway['fetchMetricDefinitions'] {
      return signals.getNavSlice().fetchMetricDefinitions;
    },
  };
}
