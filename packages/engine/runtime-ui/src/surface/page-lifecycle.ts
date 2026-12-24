import type { Page } from '@metriccanvas/page';
import type { FilterTextValueUsage } from '@metriccanvas/page/internal';
import type {
  DisplayInputs,
  PageParamValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import type { AuthRequiredEvent } from '../auth-required';
import type { MetricRowAction } from '../component-dispatch/metric-row-action';
import { createRetainedScreenData } from '../component-dispatch/retained-screen-data';
import type { PendingPeriodChoice } from '../filters/pending-period-mode';
import { createHeaderSharedState, type HeaderSharedState } from '../header-shared-state';
import type { createTableController } from '../table/controller';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import { ActivePageSession } from './active-page-session';
import {
  type CandidateReaderAdapters,
  type CandidateTimeContext,
  createCandidateReaders,
  type FilterCandidateContext,
  readFilterCandidateContext,
  reloadSessionDimensionCandidates,
} from './filter-candidates';
import { createFilterWriters, type FilterWriterAdapters } from './filter-writers';
import {
  bindDisplayInputs,
  executePageSession,
  processAuthRequired,
  SessionInputTracker,
} from './lifecycle-session-input';
import {
  activePageSections,
  dispatchMetricRowAction,
  initSessionTableController,
  nextReconciledSectionGroup,
  selectTabFromMetricAction,
  syncSessionTableState,
} from './lifecycle-table-actions';
import { initialLifecycleSnapshot, newSessionResetPatch } from './page-document-init';
import {
  createSessionBindingHost,
  type PageLifecycleDeps,
  type PageRunInput,
  type SessionBindingHost,
} from './session-context';
import {
  inlineGateway,
  type PresentationResult,
  type RuntimeFilterState,
  type SessionInput,
  type SurfaceLifecycleSnapshot,
} from './types';

export type { PageLifecycleDeps } from './session-context';

export class PageLifecycleController {
  readonly retainedScreenData = createRetainedScreenData();
  readonly sourceFilterCandidatesFor: CandidateReaderAdapters['sourceFilterCandidatesFor'];
  readonly sourceFilterPaginationFor: CandidateReaderAdapters['sourceFilterPaginationFor'];
  readonly writeDimension: FilterWriterAdapters['writeDimension'];
  readonly writeTimeRange: FilterWriterAdapters['writeTimeRange'];
  readonly writeTimePoint: FilterWriterAdapters['writeTimePoint'];
  readonly writeBoolean: FilterWriterAdapters['writeBoolean'];
  readonly writeNumberRange: FilterWriterAdapters['writeNumberRange'];
  readonly writeSearch: FilterWriterAdapters['writeSearch'];
  readonly activePageSections = activePageSections;

  private readonly inputTracker = new SessionInputTracker();
  private state: SurfaceLifecycleSnapshot = initialLifecycleSnapshot();
  private activeSession?: ActivePageSession;
  private session = 0;
  private authInvalidated = false;
  private authNotified = false;
  private authPageId = '';
  private ownedSharedState?: HeaderSharedState;
  private lastPageId?: string;
  private sessionExplicitURLFilterIds = new Set<string>();

  private publish = (patch: Partial<SurfaceLifecycleSnapshot>): void => {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state, patch);
  };

  candidateTimeContext = (): CandidateTimeContext => ({
    displayInputs: this.deps.getDisplaySnapshot(),
    filterRevision: this.state.filterRevision,
    now: this.state.candidateClock,
  });

  filterCandidateContext = (): FilterCandidateContext =>
    readFilterCandidateContext(this.state, this.deps.getDisplaySnapshot());

  receiveAuthRequired = (event: AuthRequiredEvent): void => {
    if (this.authInvalidated) {
      return;
    }
    processAuthRequired({
      event,
      authPageId: this.authPageId,
      deps: this.deps,
      disposeSession: (): void => this.dispose(),
      clearOwnedState: (): void => {
        this.activeSharedState().clear();
        this.lastPageId = undefined;
        this.sessionExplicitURLFilterIds.clear();
        this.retainedScreenData.clear();
      },
      publish: this.publish,
      isNotified: (): boolean => this.authNotified,
      markInvalidated: (): void => {
        this.authInvalidated = true;
      },
      markNotified: (): void => {
        this.authNotified = true;
      },
    });
  };

  syncTableState = (loaded: Page): void =>
    syncSessionTableState(this.state, loaded, this.publish, this.activeSession);

  selectGroup = (groupId?: string): void => {
    if (this.state.selectedGroup !== groupId) {
      this.publish({ selectedGroup: groupId });
    }
  };

  selectTab = (componentId: string, tabId: string): void => {
    if (this.state.tabSelections[componentId] === tabId) {
      return;
    }
    const next = { ...this.state.tabSelections, [componentId]: tabId };
    this.publish({ tabSelections: next });
    this.currentStream?.setActiveTabs(next);
    this.deps.urlSync.syncTabSearch(next);
  };

  selectTabFromMetric = (sourceId: string, componentId: string, tabId: string): void =>
    selectTabFromMetricAction({
      state: this.state,
      presentation: this.deps.getPresentation(),
      sourceId,
      componentId,
      tabId,
      selectTab: this.selectTab,
    });

  runMetricRowAction = (sourceId: string, action: MetricRowAction): void =>
    dispatchMetricRowAction({
      state: this.state,
      presentation: this.deps.getPresentation(),
      tableController: this.currentTableController,
      sourceId,
      action,
      selectTabFromMetric: this.selectTabFromMetric,
      scrollToTarget: this.deps.scrollToTarget,
    });

  retryCandidates = (id: string): void => this.reloadCandidates(true, id);

  choosePendingPeriod = (filterId: string, choice: PendingPeriodChoice): void => {
    const filterState = this.currentFilterState;
    if (this.state.resolvedFinalizationDates != null || !filterState) {
      return;
    }
    this.publish({
      chosenPendingPeriods: new Map(this.state.chosenPendingPeriods).set(filterId, choice),
    });
    filterState.preparing(filterId, true);
  };

  constructor(private readonly deps: PageLifecycleDeps) {
    const readers = createCandidateReaders({
      getState: (): SurfaceLifecycleSnapshot => this.state,
      getCandidateContext: this.filterCandidateContext,
      getActiveGateway: (): RuntimeDataGateway => this.currentGateway,
      getSession: (): number => this.session,
      getDeclarationPage: (): Page | undefined => this.currentDeclarationPage,
      getInitialSearch: (): string | undefined => this.inputTracker.appliedInput?.initialSearch,
    });
    const writers = createFilterWriters({
      getState: (): SurfaceLifecycleSnapshot => this.state,
      getFilterState: (): RuntimeFilterState | null => this.currentFilterState,
      getPresentation: this.deps.getPresentation,
    });
    this.sourceFilterCandidatesFor = readers.sourceFilterCandidatesFor;
    this.sourceFilterPaginationFor = readers.sourceFilterPaginationFor;
    this.writeDimension = writers.writeDimension;
    this.writeTimeRange = writers.writeTimeRange;
    this.writeTimePoint = writers.writeTimePoint;
    this.writeBoolean = writers.writeBoolean;
    this.writeNumberRange = writers.writeNumberRange;
    this.writeSearch = writers.writeSearch;
  }

  get snapshot(): SurfaceLifecycleSnapshot { return this.state; }
  get currentDeclarationPage(): Page | undefined { return this.activeSession?.declarationPage; }
  get currentRawDocument(): unknown { return this.activeSession?.rawDocument; }
  get currentResolvedParams(): { values: PageParamValues; missing: string[] } | undefined {
    return this.activeSession?.resolvedParams;
  }
  get currentTextBindings(): readonly FilterTextValueUsage[] {
    return this.activeSession?.textBindings ?? [];
  }
  get currentGateway(): RuntimeDataGateway { return this.activeSession?.gateway ?? inlineGateway; }
  get currentFilterState(): RuntimeFilterState | null {
    return this.activeSession?.filterState ?? null;
  }
  get currentStream(): PageSnapshotStream | null { return this.activeSession?.stream ?? null; }
  get currentTableController(): ReturnType<typeof createTableController> | undefined {
    return this.activeSession?.tableController;
  }
  get currentAppliedInput(): SessionInput | undefined { return this.inputTracker.appliedInput; }
  get currentSession(): number { return this.session; }
  get currentHeaderSharedState(): HeaderSharedState { return this.activeSharedState(); }

  private activeSharedState(): HeaderSharedState {
    return this.deps.getHeaderSharedState?.() ?? (this.ownedSharedState ??= createHeaderSharedState());
  }

  private createBindingHost(session: ActivePageSession): SessionBindingHost {
    return createSessionBindingHost({
      deps: this.deps,
      retainedScreenData: this.retainedScreenData,
      getState: (): SurfaceLifecycleSnapshot => this.state,
      getHeaderSharedState: (): HeaderSharedState => this.activeSharedState(),
      publish: this.publish,
      updateExplicitURLFilterIds: (ids, mode): void => {
        if (mode === 'replace') {
          this.sessionExplicitURLFilterIds = new Set(ids);
        } else {
          ids.forEach((id): Set<string> => this.sessionExplicitURLFilterIds.add(id));
        }
      },
      initTableController: (loaded): void =>
        initSessionTableController({
          session,
          loaded,
          deps: this.deps,
          getState: (): SurfaceLifecycleSnapshot => this.state,
          candidateTimeContext: this.candidateTimeContext,
          syncTableState: this.syncTableState,
        }),
      syncTableState: this.syncTableState,
    });
  }

  applySessionInput(
    next: SessionInput,
    adapter?: RuntimeNavigation,
    emit?: (event: RuntimeViewEvent) => void,
  ): void {
    // URL feedback can arrive before the destination document. Keep the source session live.
    if (this.deps.iocNav.shouldIgnoreSessionFeedback(this.inputTracker.appliedInput, next)) {
      return;
    }
    const absorbPorts = {
      deps: this.deps,
      authInvalidated: this.authInvalidated,
      session: this.activeSession,
      getState: (): SurfaceLifecycleSnapshot => this.state,
      publish: this.publish,
      syncPresentation: (page: Page): void => this.syncPresentation(page),
    };
    const previousInspector = this.inputTracker.appliedInput?.dataInspector;
    if (this.inputTracker.tryAbsorb(absorbPorts, next, adapter, emit)) {
      if (previousInspector !== next.dataInspector) {
        this.currentStream?.setDataInspector?.(next.dataInspector);
      }
      return;
    }
    const prevInput = this.inputTracker.appliedInput;
    const previousPageId = this.currentDeclarationPage?.id ?? this.lastPageId;
    const previousExplicitURLIds = new Set(this.sessionExplicitURLFilterIds);
    if (prevInput && next.dataGateway !== prevInput.dataGateway) {
      this.activeSharedState().clear();
    }
    if (prevInput) {
      this.dispose();
    }
    this.inputTracker.recordRestart(next, adapter);
    void this.run({
      ...next,
      navigationAdapter: adapter,
      emit,
      previousPageId,
      previousExplicitURLIds,
    });
  }

  dispose(): void {
    this.deps.closeDetail(false);
    this.publish({ fetchMetricDefinitions: undefined });
    this.deps.resetExports();
    this.inputTracker.resetForDispose();
    this.session += 1;
    const outgoing = this.activeSession;
    this.activeSession = undefined;
    outgoing?.dispose();
    this.deps.iocNav.clearPendingOffice();
    this.deps.urlSync.resetSessionSearch();
  }

  destroy(): void {
    this.dispose();
    this.ownedSharedState?.dispose();
    this.ownedSharedState = undefined;
    this.lastPageId = undefined;
    this.sessionExplicitURLFilterIds.clear();
  }

  clearDisplaySnapshot(): void {
    this.retainedScreenData.clear();
    this.publish({ sourceSnapshot: undefined });
    this.activeSession?.notifyDisplaySnapshot(undefined);
  }

  subscribeDisplayInputs(source?: DisplayInputs): () => void {
    return bindDisplayInputs(
      {
        isAuthInvalidated: (): boolean => this.authInvalidated,
        onClear: (): void => this.clearDisplaySnapshot(),
        onSnapshot: (snapshot): void => {
          this.publish({ sourceSnapshot: snapshot });
          this.activeSession?.notifyDisplaySnapshot(snapshot);
        },
      },
      source,
    );
  }

  syncPresentation(page: Page): void {
    this.currentStream?.syncPresentation?.();
    this.syncTableState(page);
  }

  reconcileSelectedGroup(presentation: PresentationResult | null): void {
    const next = nextReconciledSectionGroup(this.state, presentation);
    if (next !== this.state.selectedGroup) {
      this.publish({ selectedGroup: next });
    }
  }

  async run(input: PageRunInput): Promise<void> {
    if (this.authInvalidated) {
      return;
    }
    const session = this.startNewSession(input.navigationAdapter, input.emit);
    // 保持异步初始化接缝，避免外层 effect 把初始化中的状态读取纳入依赖。
    await Promise.resolve();
    if (!session.isCurrent()) {
      return;
    }
    this.publish({ candidateClock: new Date() });
    await executePageSession({
      session,
      host: this.createBindingHost(session),
      runInput: input,
      activeSearch: this.inputTracker.appliedInput?.initialSearch ?? input.initialSearch,
      onAuthRequired: this.receiveAuthRequired,
      onPageLoaded: (pageId): void => {
        this.lastPageId = pageId;
        this.authPageId = pageId;
      },
    });
  }

  private startNewSession(
    navigationAdapter?: RuntimeNavigation,
    emit?: (event: RuntimeViewEvent) => void,
  ): ActivePageSession {
    this.deps.resetExports();
    const outgoing = this.activeSession;
    const session = new ActivePageSession(
      ++this.session,
      (): boolean => this.activeSession === session && !this.authInvalidated,
      navigationAdapter,
      emit,
    );
    this.activeSession = session;
    outgoing?.dispose();
    this.deps.urlSync.setNavigationMessage('');
    this.deps.iocNav.setRegionURLIssue('');
    this.deps.closeDetail(false);
    this.publish(newSessionResetPatch());
    return session;
  }

  private reloadCandidates(force: boolean, filterId?: string): void {
    reloadSessionDimensionCandidates({
      state: this.state,
      displaySnapshot: this.deps.getDisplaySnapshot(),
      candidateSession: this.activeSession?.candidateSession,
      loader: this.activeSession?.candidatesLoader,
      filterId,
      force,
    });
  }

  /** Hot-switch locale: refetch non-inline sources and reload locale-keyed candidates while preserving filter selections. */
  notifyLocaleChange(): void {
    if (this.state.pageState.phase !== 'ready' || this.authInvalidated) {
      return;
    }
    this.currentStream?.refreshAllQueries?.();
    this.reloadCandidates(false);
  }
}
