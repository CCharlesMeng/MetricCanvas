import type { createSourceCandidateSession } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import type {
  createDimensionValuesLoader,
  DisplaySnapshot,
  ExecutionBootstrap,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import type { RetainedScreenData } from '../component-dispatch/retained-screen-data';
import type { filterTextPage } from '../filters/filter-text';
import type { HeaderSharedState } from '../header-shared-state';
import type { createTableController } from '../table/controller';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import type { FilterCandidateContext } from './filter-candidates';
import type { IocNavigationController } from './ioc-navigation-controller';
import type { PageCapabilities, RuntimeFilterState, SurfaceLifecycleSnapshot } from './types';
import type { UrlParamSyncController } from './url-param-sync';

export interface SessionRunContext {
  loaded: Page;
  capabilities: PageCapabilities;
  textBindings: Parameters<typeof filterTextPage>[1];
  nextCandidateSession: ReturnType<typeof createSourceCandidateSession>;
  signal: AbortSignal;
  search: string;
  navigationAdapter: RuntimeNavigation | undefined;
  emit: ((event: RuntimeViewEvent) => void) | undefined;
  revisionId: string | undefined;
  bootstrap: ExecutionBootstrap | undefined;
  mySession: number;
  previousPageId?: string;
  previousExplicitURLIds?: ReadonlySet<string>;
}

export interface SessionBindingHost {
  readonly retainedScreenData: RetainedScreenData;
  readonly urlSync: UrlParamSyncController;
  readonly iocNav: IocNavigationController;
  getHeaderSharedState?: () => HeaderSharedState;
  setSessionExplicitURLFilterIds?: (ids: ReadonlySet<string>) => void;
  addSessionExplicitURLFilterIds?: (ids: ReadonlySet<string>) => void;
  getState: () => SurfaceLifecycleSnapshot;
  publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  addDisposer: (fn: () => void) => void;
  isSessionCurrent: (mySession: number) => boolean;
  isAuthInvalidated: () => boolean;
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getDeclarationPage: () => Page | undefined;
  getFilterEditingReadOnly: () => boolean | undefined;
  getActiveGateway: () => RuntimeDataGateway;
  getLocale?: () => string | undefined;
  getCandidateSession: () => ReturnType<typeof createSourceCandidateSession> | undefined;
  getStream: () => PageSnapshotStream | null;
  setStream: (stream: PageSnapshotStream | null) => void;
  setFilterState: (state: RuntimeFilterState | null) => void;
  getCandidatesLoader: () => ReturnType<typeof createDimensionValuesLoader> | null;
  setCandidatesLoader: (loader: ReturnType<typeof createDimensionValuesLoader> | null) => void;
  setRefreshPeriodFactsHandler: (
    handler: ((snapshot: DisplaySnapshot | undefined) => void) | undefined,
  ) => void;
  createSessionTableController: (loaded: Page) => void;
  getTableController: () => ReturnType<typeof createTableController> | undefined;
  syncTableState: (loaded: Page) => void;
  filterCandidateContext: () => FilterCandidateContext;
  closeDetail: (restoreFocus?: boolean) => void;
  cancelBlockedExports: (page: Page) => void;
}
