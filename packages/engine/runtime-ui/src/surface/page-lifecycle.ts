import {
  type FilterValues,
  type ValueSets,
  createSourceCandidateSession,
  inheritFinalizationCache,
} from '@metriccanvas/data-execution/runtime';
import { canonicalizeJson, type Page } from '@metriccanvas/page';
import {
  type Component,
  collectFilterTextValueReferences,
  type DimensionFilterDeclaration,
  derivePageCapabilities,
  type FilterTextValueUsage,
  type NumberRangeValue,
  parseRuntimePage,
  resolveParamTextValues,
  type TimeRangeValue,
} from '@metriccanvas/page/internal';
import type {
  createDimensionValuesLoader,
  DisplayInputs,
  DisplaySnapshot,
  ExecutionBootstrap,
  PageParamValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import { invalidateAiSummaryPage } from '../ai-summary/runtime/session';
import {
  type AuthRequiredEvent,
  createAuthRequiredGateway,
  notifyAuthRequired,
} from '../auth-required';
import { filterTextPage, periodFactPage } from '../filters/filter-text';
import type { PendingPeriodChoice } from '../filters/pending-period-mode';
import { type MetricRowAction, resolveFilterTableTarget } from '../component-dispatch/metric-row-action';
import { createRetainedScreenData } from '../component-dispatch/retained-screen-data';
import { warnRuntimeFallback } from '../runtime-errors';
import { selectedSectionGroup, visibleSections } from '../section-navigation';
import { createTableController } from '../table/controller';
import type { AiSummaryConfig, RuntimeNavigation, RuntimeViewEvent } from '../types';
import { sameNavigationShape, samePageURLInput, sameURLSearch } from '../url-search';
import {
  computeDataSemanticSignature,
  type DocumentHotPatchResult,
  evaluateDocumentHotPatch,
} from './document-hot-patch';
import {
  type CandidateTimeContext,
  type FilterCandidateContext,
  sourceFilterCandidates,
  sourceFilterPagination,
} from './filter-candidates';
import { createHeaderSharedState, type HeaderSharedState } from '../header-shared-state';
import {
  writeBooleanFilter,
  writeDimensionFilter,
  writeNumberRangeFilter,
  writeSearchFilter,
  writeTimePointFilter,
  writeTimeRangeFilter,
} from './filter-writers';
import type { IocNavigationController } from './ioc-navigation-controller';
import {
  initialLifecycleSnapshot,
  type ParseDocumentOutcome,
  parseAndValidateDocument,
} from './page-document-init';
import {
  activateSessionFilterState,
  attachOrchestratorAndLoaders,
  loadOneDimensionCandidates,
  prepareSessionFilters,
  type SessionBindingHost,
  type SessionRunContext,
} from './session-runtime-binding';
import { withLocaleGateway } from './locale-gateway';
import {
  inlineGateway,
  type PresentationResult,
  type RuntimeFilterState,
  type SessionInput,
  type SurfaceLifecycleSnapshot,
} from './types';
import type { UrlParamSyncController } from './url-param-sync';

export {
  collectPendingInitialFilters,
  computePeriodFactKey,
  localFilterInitializationIssue,
  parseAndValidateDocument,
  seedPendingInitialFilters,
  singleOptionSelected,
  visibleValidationErrors,
} from './page-document-init';

export interface PageLifecycleDeps {
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getValueSets?: () => import('@metriccanvas/data-execution/runtime').ValueSets | undefined;
  getFilterEditingReadOnly: () => boolean | undefined;
  getAiSummary: () => AiSummaryConfig | undefined;
  getHeaderSharedState?: () => HeaderSharedState | undefined;
  getOnAuthRequired: () => ((event: AuthRequiredEvent) => void) | undefined;
  getOnEvent: () => ((event: RuntimeViewEvent) => void) | undefined;
  getPresentation: () => PresentationResult | null;
  getLocale?: () => string | undefined;
  urlSync: UrlParamSyncController;
  iocNav: IocNavigationController;
  closeDetail: (restoreFocus?: boolean) => void;
  resetExports: () => void;
  scrollToTarget?: (page: Page, targetId: string, sourceId: string) => void;
  cancelBlockedExports: (page: Page) => void;
  clearSummaryCapture: () => void;
  onChange: (snapshot: SurfaceLifecycleSnapshot, patch: Partial<SurfaceLifecycleSnapshot>) => void;
}

interface TableHierarchyInputs {
  gateway: RuntimeDataGateway;
  filters: FilterValues;
  params: PageParamValues;
  blocked: string[];
  displaySnapshot: DisplaySnapshot | undefined;
  filterRevision: number;
}

export class PageLifecycleController {
  readonly retainedScreenData = createRetainedScreenData();
  private state: SurfaceLifecycleSnapshot = initialLifecycleSnapshot();
  private declarationPage: Page | undefined;
  private rawDocument: unknown;
  private resolvedParams: { values: PageParamValues; missing: string[] } | undefined;
  private textBindings: readonly FilterTextValueUsage[] = [];
  private activeGateway: RuntimeDataGateway = inlineGateway;
  private candidateSession: ReturnType<typeof createSourceCandidateSession> | undefined;
  private filterState: RuntimeFilterState | null = null;
  private candidatesLoader: ReturnType<typeof createDimensionValuesLoader> | null = null;
  private stream: PageSnapshotStream | null = null;
  private tableController: ReturnType<typeof createTableController> | undefined;
  private appliedInput: SessionInput | undefined;
  private appliedDocumentSignature: string | undefined;
  private appliedNavigation: RuntimeNavigation | undefined;
  private activeSemanticSignature: string | undefined;
  private activeRunContext: SessionRunContext | undefined;
  private session = 0;
  private disposers: Array<() => void> = [];
  private authInvalidated = false;
  private authNotified = false;
  private authPageId = '';
  private refreshPeriodFactsHandler: ((snapshot: DisplaySnapshot | undefined) => void) | undefined;
  private ownedSharedState: HeaderSharedState | undefined;
  private lastPageId: string | undefined;
  private sessionExplicitURLFilterIds = new Set<string>();

  constructor(private readonly deps: PageLifecycleDeps) {}

  get snapshot(): SurfaceLifecycleSnapshot {
    return this.state;
  }
  get currentDeclarationPage(): Page | undefined {
    return this.declarationPage;
  }
  get currentRawDocument(): unknown {
    return this.rawDocument;
  }
  get currentResolvedParams(): { values: PageParamValues; missing: string[] } | undefined {
    return this.resolvedParams;
  }
  get currentTextBindings(): readonly FilterTextValueUsage[] {
    return this.textBindings;
  }
  get currentGateway(): RuntimeDataGateway {
    return this.activeGateway;
  }
  get currentFilterState(): RuntimeFilterState | null {
    return this.filterState;
  }
  get currentStream(): PageSnapshotStream | null {
    return this.stream;
  }
  get currentTableController(): ReturnType<typeof createTableController> | undefined {
    return this.tableController;
  }
  get currentAppliedInput(): SessionInput | undefined {
    return this.appliedInput;
  }
  get currentSession(): number {
    return this.session;
  }
  get currentHeaderSharedState(): HeaderSharedState {
    return this.activeSharedState();
  }

  private activeSharedState(): HeaderSharedState {
    const external = this.deps.getHeaderSharedState?.();
    if (external) {
      return external;
    }
    return (this.ownedSharedState ??= createHeaderSharedState());
  }

  private publish(patch: Partial<SurfaceLifecycleSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state, patch);
  }

  private createBindingHost(): SessionBindingHost {
    return {
      retainedScreenData: this.retainedScreenData,
      urlSync: this.deps.urlSync,
      iocNav: this.deps.iocNav,
      getHeaderSharedState: (): HeaderSharedState => this.activeSharedState(),
      setSessionExplicitURLFilterIds: (ids): void => {
        this.sessionExplicitURLFilterIds = new Set(ids);
      },
      addSessionExplicitURLFilterIds: (ids): void => {
        for (const id of ids) {
          this.sessionExplicitURLFilterIds.add(id);
        }
      },
      getState: (): SurfaceLifecycleSnapshot => this.state,
      publish: (patch): void => this.publish(patch),
      addDisposer: (fn): number => this.disposers.push(fn),
      isSessionCurrent: (mySession): boolean => this.session === mySession,
      isAuthInvalidated: (): boolean => this.authInvalidated,
      getDisplaySnapshot: this.deps.getDisplaySnapshot,
      getDeclarationPage: (): Page | undefined => this.declarationPage,
      getFilterEditingReadOnly: this.deps.getFilterEditingReadOnly,
      getActiveGateway: (): RuntimeDataGateway => this.activeGateway,
      getLocale: this.deps.getLocale,
      getCandidateSession: (): typeof this.candidateSession => this.candidateSession,
      getStream: (): PageSnapshotStream | null => this.stream,
      setStream: (stream): void => {
        this.stream = stream;
      },
      setFilterState: (state): void => {
        this.filterState = state;
      },
      getCandidatesLoader: (): typeof this.candidatesLoader => this.candidatesLoader,
      setCandidatesLoader: (loader): void => {
        this.candidatesLoader = loader;
      },
      setRefreshPeriodFactsHandler: (handler): void => {
        this.refreshPeriodFactsHandler = handler;
      },
      createSessionTableController: (loaded): void => this.createSessionTableController(loaded),
      getTableController: (): typeof this.tableController => this.tableController,
      syncTableState: this.syncTableState,
      filterCandidateContext: this.filterCandidateContext,
      closeDetail: this.deps.closeDetail,
      cancelBlockedExports: this.deps.cancelBlockedExports,
    };
  }

  candidateTimeContext = (): CandidateTimeContext => ({
    displayInputs: this.deps.getDisplaySnapshot(),
    filterRevision: this.state.filterRevision,
    now: this.state.candidateClock,
  });

  filterCandidateContext = (): FilterCandidateContext => ({
    ...this.candidateTimeContext(),
    page: this.state.pageState.phase === 'ready' ? this.state.pageState.page : undefined,
  });

  sourceFilterCandidatesFor = (declaration: DimensionFilterDeclaration): ReturnType<typeof sourceFilterCandidates> =>
    sourceFilterCandidates(
      declaration,
      this.state.declarations,
      this.state.filterValues,
      this.state.dimensionCandidates,
      this.filterCandidateContext(),
    );

  sourceFilterPaginationFor = (declaration: DimensionFilterDeclaration): ReturnType<typeof sourceFilterPagination> =>
    sourceFilterPagination({
      declaration,
      declarations: this.state.declarations,
      filterValues: this.state.filterValues,
      candidateContext: this.filterCandidateContext(),
      activeGateway: this.activeGateway,
      initializing: this.state.initializing,
      preparingFilters: this.state.preparingFilters,
      session: this.session,
      declarationPage: this.declarationPage,
      initialSearch: this.appliedInput?.initialSearch,
    });

  private resolveActivePageForSearch(document: unknown): Page | undefined {
    if (this.declarationPage) {
      return this.declarationPage;
    }
    const parsed = parseRuntimePage(document);
    return parsed.ok ? parsed.page : undefined;
  }

  private isSameDocument(prevDoc: unknown, nextDoc: unknown): boolean {
    if (nextDoc === prevDoc) {
      return true;
    }
    try {
      this.appliedDocumentSignature ??= canonicalizeJson(prevDoc);
      return canonicalizeJson(nextDoc) === this.appliedDocumentSignature;
    } catch {
      return false;
    }
  }

  private syncLiveNavigation(
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    this.appliedNavigation = adapter;
    if (this.activeRunContext) {
      this.activeRunContext.navigationAdapter = adapter;
      this.activeRunContext.emit = emit;
    }
    this.deps.urlSync.updateNavigation(adapter, emit);
  }

  private isSameSessionTransport(
    prev: SessionInput,
    next: SessionInput,
    adapter: RuntimeNavigation | undefined,
  ): boolean {
    return (
      !this.authInvalidated &&
      this.isSameDocument(prev.document, next.document) &&
      next.dataGateway === prev.dataGateway &&
      next.pageRevisionId === prev.pageRevisionId &&
      next.execution === prev.execution &&
      sameNavigationShape(adapter, this.appliedNavigation)
    );
  }

  private shouldKeepSessionForEquivalentSearch(
    next: SessionInput,
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): boolean {
    const prev = this.appliedInput;
    if (!prev || !this.isSameSessionTransport(prev, next, adapter)) {
      return false;
    }
    const hasSession = this.deps.urlSync.hasSessionSearch();
    const sessionSearch = this.deps.urlSync.getSessionSearch();
    if (
      sameURLSearch(next.initialSearch, prev.initialSearch) ||
      (hasSession && sameURLSearch(next.initialSearch, sessionSearch))
    ) {
      this.syncLiveNavigation(adapter, emit);
      this.appliedInput = next;
      return true;
    }
    const page = this.resolveActivePageForSearch(next.document);
    if (!page) {
      return false;
    }
    const equivalent =
      samePageURLInput(page, next.initialSearch, prev.initialSearch) ||
      (hasSession && samePageURLInput(page, next.initialSearch, sessionSearch));
    if (!equivalent) {
      return false;
    }
    this.syncLiveNavigation(adapter, emit);
    this.appliedInput = next;
    this.deps.urlSync.syncPreservedHostSearch(page, next.initialSearch);
    return true;
  }

  applySessionInput(
    next: SessionInput,
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    // URL feedback can arrive before the destination document. Keep the source session live.
    if (this.deps.iocNav.shouldIgnoreSessionFeedback(this.appliedInput, next)) {
      return;
    }
    if (this.shouldKeepSessionForEquivalentSearch(next, adapter, emit)) {
      return;
    }
    const hotPatch = evaluateDocumentHotPatch({
      state: this.state,
      prevInput: this.appliedInput,
      nextInput: next,
      prevNavigation: this.appliedNavigation,
      nextNavigation: adapter,
      authInvalidated: this.authInvalidated,
      declarationPage: this.declarationPage,
      filterState: this.filterState,
      stream: this.stream,
      activeSemanticSignature: this.activeSemanticSignature,
      sessionSearch: this.deps.urlSync.getSessionSearch(),
      hasSessionSearch: this.deps.urlSync.hasSessionSearch(),
    });
    if (hotPatch) {
      this.applyHotPatch(hotPatch, next, adapter, emit);
      return;
    }
    const previousPageId = this.declarationPage?.id ?? this.lastPageId;
    const previousExplicitURLIds = new Set(this.sessionExplicitURLFilterIds);
    if (this.appliedInput && next.dataGateway !== this.appliedInput.dataGateway) {
      this.activeSharedState().clear();
    }
    if (this.appliedInput) {
      this.dispose();
    }
    this.appliedInput = next;
    this.appliedDocumentSignature = undefined;
    this.appliedNavigation = adapter;
    void this.run(
      next.document,
      next.dataGateway,
      next.initialSearch,
      adapter,
      emit,
      next.pageRevisionId,
      next.execution,
      previousPageId,
      previousExplicitURLIds,
    );
  }

  private applyHotPatch(
    patch: DocumentHotPatchResult,
    next: SessionInput,
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    this.deps.closeDetail(false);
    this.declarationPage = patch.loaded;
    this.rawDocument = next.document;
    this.resolvedParams = patch.params;
    this.textBindings = patch.textBindings;
    this.appliedInput = next;
    this.appliedDocumentSignature = undefined;
    this.appliedNavigation = adapter;
    this.activeSemanticSignature = patch.semanticSignature;
    if (this.activeRunContext) {
      this.activeRunContext.loaded = patch.loaded;
      this.activeRunContext.capabilities = patch.capabilities;
      this.activeRunContext.textBindings = patch.textBindings;
      this.activeRunContext.navigationAdapter = adapter;
      this.activeRunContext.emit = emit;
    }
    this.filterState?.configurePage(patch.loaded);
    this.deps.urlSync.bindSession(
      patch.loaded,
      this.deps.urlSync.getSessionSearch(),
      adapter,
      emit,
      (): Record<string, string> => this.state.tabSelections,
    );
    this.deps.urlSync.syncPreservedHostSearch(patch.loaded, next.initialSearch);
    this.tableController?.updatePage(patch.loaded);
    const tabsChanged =
      canonicalizeJson(patch.tabSelections) !== canonicalizeJson(this.state.tabSelections);
    const presentationPage = periodFactPage(
      filterTextPage(
        patch.loaded,
        patch.textBindings,
        this.state.filterValues,
        this.filterState?.preparation(),
      ),
      this.deps.getDisplaySnapshot(),
      this.filterState?.revision ?? this.state.filterRevision,
    );
    this.publish({
      pageState: { phase: 'ready', page: presentationPage, capabilities: patch.capabilities },
      declarations: presentationPage.filters ?? [],
      initialTabs: patch.initialTabs,
      tabSelections: patch.tabSelections,
      selectedGroup: patch.selectedGroup,
    });
    if (tabsChanged) {
      this.stream?.setActiveTabs(patch.tabSelections);
    }
    this.syncPresentation(presentationPage);
  }

  private flushSessionDisposers(): void {
    for (const fn of this.disposers) {
      fn();
    }
    this.disposers = [];
    this.filterState = null;
    this.stream = null;
  }

  dispose(): void {
    this.deps.closeDetail(false);
    this.publish({ fetchMetricDefinitions: undefined });
    this.deps.resetExports();
    this.tableController?.dispose();
    this.tableController = undefined;
    this.declarationPage = undefined;
    this.rawDocument = undefined;
    this.resolvedParams = undefined;
    this.appliedDocumentSignature = undefined;
    this.appliedNavigation = undefined;
    this.activeSemanticSignature = undefined;
    this.activeRunContext = undefined;
    this.session += 1;
    this.flushSessionDisposers();
    this.textBindings = [];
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

  receiveAuthRequired = (event: AuthRequiredEvent): void => {
    if (this.authInvalidated) {
      return;
    }
    const callback = this.deps.getOnAuthRequired();
    if (callback) {
      this.authInvalidated = true;
      this.dispose();
      this.clearAuthData();
      this.publish({ pageState: { phase: 'auth-required' } });
    }
    if (!this.authNotified) {
      this.authNotified = true;
      notifyAuthRequired(this.deps.getOnEvent(), event);
    }
    if (callback) {
      notifyAuthRequired(callback, event);
    }
  };

  private clearAuthData(): void {
    invalidateAiSummaryPage(this.deps.getAiSummary(), this.authPageId);
    this.activeSharedState().clear();
    this.lastPageId = undefined;
    this.sessionExplicitURLFilterIds.clear();
    this.retainedScreenData.clear();
    this.deps.clearSummaryCapture();
    this.declarationPage = undefined;
    this.rawDocument = undefined;
    this.resolvedParams = undefined;
    this.activeGateway = inlineGateway;
    this.deps.urlSync.clearTargetInputs();
    this.publish({
      snapshots: new Map(),
      dimensionCandidates: new Map(),
      filterValues: new Map(),
      pageParams: new Map(),
      tableViews: {},
      appliedTableHeaderFilters: {},
      tablePageSizes: {},
      sourceSnapshot: undefined,
      declarations: [],
      blockedFilters: [],
      confirmationFilters: [],
      tabSelections: {},
      initialTabs: new Map(),
    });
  }

  clearDisplaySnapshot(): void {
    this.retainedScreenData.clear();
    this.publish({ sourceSnapshot: undefined });
    this.refreshPeriodFactsHandler?.(undefined);
  }

  subscribeDisplayInputs(source: DisplayInputs | undefined): () => void {
    if (!source) {
      this.clearDisplaySnapshot();
      return (): void => {};
    }
    let stopped = false;
    const update = (snapshot: DisplaySnapshot): void => {
      if (stopped || this.authInvalidated) {
        return;
      }
      if (
        !snapshot ||
        typeof snapshot.permissionRevision !== 'string' ||
        !snapshot.permissionRevision
      ) {
        this.clearDisplaySnapshot();
        return;
      }
      this.publish({ sourceSnapshot: snapshot });
      this.refreshPeriodFactsHandler?.(snapshot);
    };
    let unsubscribe = (): void => {};
    try {
      unsubscribe = source.subscribe(update);
      update(source.getSnapshot());
    } catch (cause) {
      warnRuntimeFallback('DISPLAY_INPUTS', '订阅展示上下文快照失败', cause);
      this.clearDisplaySnapshot();
    }
    return (): void => {
      stopped = true;
      unsubscribe();
    };
  }

  syncPresentation(page: Page): void {
    this.stream?.syncPresentation?.();
    this.syncTableState(page);
  }

  syncTableState = (loaded: Page): void => {
    if (!this.tableController) {
      return;
    }
    const captured = this.tableController.captureTables(loaded.sections);
    this.publish({
      tableViews: captured.views,
      appliedTableHeaderFilters: captured.headers,
      tablePageSizes: captured.pageSizes,
      tableRevision: this.state.tableRevision + 1,
    });
  };

  reconcileSelectedGroup(presentation: PresentationResult | null): void {
    if (this.state.pageState.phase !== 'ready' || !this.state.pageState.page.sectionGroups) {
      return;
    }
    const groups = this.state.pageState.page.sectionGroups.filter(
      (group): boolean => presentation?.groups.get(group.id)?.eligible !== false,
    );
    const next = selectedSectionGroup(
      { ...this.state.pageState.page, sectionGroups: groups },
      this.state.selectedGroup,
    );
    if (next !== this.state.selectedGroup) {
      this.publish({ selectedGroup: next });
    }
  }

  selectGroup = (groupId: string | undefined): void => {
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
    this.stream?.setActiveTabs(next);
    this.deps.urlSync.syncTabSearch(next);
  };

  selectTabFromMetric = (sourceId: string, componentId: string, tabId: string): void => {
    const presentation = this.deps.getPresentation();
    if (
      this.state.initializing ||
      this.state.pageState.phase !== 'ready' ||
      presentation?.component(sourceId).enabled === false ||
      presentation?.component(componentId).enabled === false
    ) {
      return;
    }
    const sections = this.activePageSections(
      this.state.pageState.page,
      presentation?.sections ?? this.state.pageState.page.sections,
      presentation,
      this.state.selectedGroup,
    );
    const target = sections
      .flatMap((section): Component[] => section.components)
      .find((component): boolean => component.id === componentId);
    if (target?.type === 'tabContainer' && target.props.tabs.some((tab): boolean => tab.id === tabId)) {
      this.selectTab(componentId, tabId);
    }
  };

  runMetricRowAction = (sourceId: string, action: MetricRowAction): void => {
    const presentation = this.deps.getPresentation();
    if (
      this.state.initializing ||
      this.state.pageState.phase !== 'ready' ||
      presentation?.component(sourceId).enabled === false
    ) {
      return;
    }
    if ('selectTab' in action && action.selectTab) {
      this.selectTabFromMetric(sourceId, action.selectTab.componentId, action.selectTab.tabId);
    }
    if ('filterTable' in action && action.filterTable) {
      this.filterTableFromMetric(action.filterTable);
    }
    if (action.scrollTo !== undefined) {
      this.deps.scrollToTarget?.(this.state.pageState.page, action.scrollTo, sourceId);
    }
  };

  private filterTableFromMetric(targetSpec: {
    componentId: string;
    field: string;
    values: ReadonlyArray<string | number>;
  }): void {
    if (this.state.pageState.phase !== 'ready' || !this.tableController) {
      return;
    }
    const target = resolveFilterTableTarget(
      this.state.pageState.page,
      this.deps.getPresentation(),
      this.tableController,
      targetSpec.componentId,
      targetSpec.field,
    );
    if (!target) {
      return;
    }
    this.tableController.header(target, targetSpec.field, {
      mode: 'select',
      values: [...targetSpec.values],
    });
  }

  activePageSections(
    page: Page,
    sections: Page['sections'],
    presentation: PresentationResult | null,
    selectedGroup: string | undefined,
  ): Page['sections'] {
    const sectionGroups = page.sectionGroups?.filter(
      (group): boolean => presentation?.groups.get(group.id)?.eligible !== false,
    );
    return visibleSections({ ...page, sections, sectionGroups }, selectedGroup);
  }

  async run(
    raw: unknown,
    gatewayOverride: RuntimeDataGateway | undefined,
    search: string,
    navigationAdapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
    revisionId: string | undefined,
    bootstrap: ExecutionBootstrap | undefined,
    previousPageId?: string,
    previousExplicitURLIds?: ReadonlySet<string>,
  ): Promise<void> {
    if (this.authInvalidated) {
      return;
    }
    const mySession = this.resetForNewSession();
    // 保持异步初始化接缝，避免外层 effect 把初始化中的状态读取纳入依赖。
    await Promise.resolve();
    if (this.session !== mySession || this.authInvalidated) {
      return;
    }
    this.publish({ candidateClock: new Date() });

    const activeSearch = this.appliedInput?.initialSearch ?? search;
    const parsed = parseAndValidateDocument(raw, activeSearch, gatewayOverride, bootstrap);
    if (!parsed.ok) {
      this.publishParseFailure(parsed, emit);
      return;
    }
    const { loaded, paramDeclarations, params, initialTabs, tabSelections, selectedGroup } = parsed;
    this.lastPageId = loaded.id;
    this.publish({ pageParams: params.values, initialTabs, tabSelections, selectedGroup });
    this.deps.urlSync.bindSession(
      loaded,
      activeSearch,
      navigationAdapter,
      emit,
      (): Record<string, string> => this.state.tabSelections,
    );

    const { nextCandidateSession, finalizationController, capabilities, textBindings } =
      this.setupSessionGateways(raw, loaded, params, gatewayOverride, revisionId);
    this.activeSemanticSignature = computeDataSemanticSignature(loaded, params, textBindings);
    const host = this.createBindingHost();
    const ctx: SessionRunContext = {
      loaded,
      capabilities,
      textBindings,
      nextCandidateSession,
      signal: finalizationController.signal,
      search: activeSearch,
      navigationAdapter,
      emit,
      revisionId,
      bootstrap,
      mySession,
      previousPageId,
      previousExplicitURLIds,
    };
    this.activeRunContext = ctx;
    const prepared = await prepareSessionFilters(host, ctx, paramDeclarations);
    // Re-check session currency in run(): promise unwrapping from prepareSessionFilters yields a microtask where dispose() may run.
    if (!prepared || this.session !== mySession || this.authInvalidated) {
      return;
    }
    const filterState = activateSessionFilterState(host, loaded, prepared, emit);
    if (!filterState) {
      return;
    }
    attachOrchestratorAndLoaders(host, ctx, filterState, prepared);
  }

  private resetForNewSession(): number {
    this.deps.resetExports();
    this.tableController?.dispose();
    this.tableController = undefined;
    this.activeSemanticSignature = undefined;
    this.activeRunContext = undefined;
    const mySession = ++this.session;
    this.flushSessionDisposers();
    this.deps.urlSync.setNavigationMessage('');
    this.deps.iocNav.setRegionURLIssue('');
    this.deps.closeDetail(false);
    this.publish({
      filterRevision: 0,
      initializing: true,
      pageState: { phase: 'loading' },
      snapshots: new Map(),
      blockedFilters: [],
      confirmationFilters: [],
      preparingFilters: [],
      filterValues: new Map(),
      resolvedFinalizationDates: undefined,
      initialPeriodModes: new Map(),
      chosenPendingPeriods: new Map(),
      dimensionCandidates: new Map(),
      tableViews: {},
      selectedGroup: undefined,
      tablePageSizes: {},
      appliedTableHeaderFilters: {},
    });
    return mySession;
  }

  private publishParseFailure(
    outcome: Extract<ParseDocumentOutcome, { ok: false }>,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    if (outcome.phase === 'version-error') {
      this.publish({ pageState: { phase: 'version-error', error: outcome.error } });
      emit?.(outcome.error);
      return;
    }
    if (outcome.phase === 'configuration-error') {
      this.publish({ pageState: { phase: 'configuration-error', error: outcome.error } });
      emit?.({ type: 'configuration-error', ...outcome.error });
      return;
    }
    this.publish({ pageState: { phase: 'invalid', errors: outcome.visibleErrors } });
    emit?.({ type: 'invalid', errors: outcome.rawErrors });
  }

  private setupSessionGateways(
    raw: unknown,
    loaded: Page,
    params: { values: PageParamValues; missing: string[] },
    gatewayOverride: RuntimeDataGateway | undefined,
    revisionId: string | undefined,
  ): {
    nextCandidateSession: ReturnType<typeof createSourceCandidateSession>;
    finalizationController: AbortController;
    capabilities: ReturnType<typeof derivePageCapabilities>;
    textBindings: ReturnType<typeof collectFilterTextValueReferences>;
  } {
    this.authPageId = loaded.id;
    const authGateway = createAuthRequiredGateway(
      gatewayOverride ?? inlineGateway,
      this.receiveAuthRequired,
    );
    this.disposers.push((): void => authGateway.dispose());
    const localeAuthGateway = withLocaleGateway(authGateway.gateway, this.deps.getLocale);
    const nextCandidateSession = createSourceCandidateSession(loaded, localeAuthGateway, {
      displayInputs: (): DisplaySnapshot | undefined => this.deps.getDisplaySnapshot(),
      filterRevision: (): number => this.state.filterRevision,
      clock: (): Date => this.state.candidateClock,
    });
    const sessionGateway = withLocaleGateway(nextCandidateSession.gateway, this.deps.getLocale);
    inheritFinalizationCache(sessionGateway, authGateway.gateway);
    this.candidateSession = nextCandidateSession;
    this.activeGateway = sessionGateway;
    this.disposers.push((): void => {
      nextCandidateSession.dispose();
      if (this.candidateSession === nextCandidateSession) {
        this.candidateSession = undefined;
      }
    });
    const finalizationController = new AbortController();
    this.disposers.push((): void => finalizationController.abort());
    this.retainedScreenData.select(loaded, gatewayOverride, revisionId);
    this.declarationPage = loaded;
    this.rawDocument = raw;
    this.resolvedParams = params;
    const capabilities = derivePageCapabilities(loaded);
    const textBindings = collectFilterTextValueReferences(
      resolveParamTextValues(raw, {
        values: params.values,
        missingParams: new Set(params.missing),
      }),
    );
    this.textBindings = textBindings;
    this.publish({
      fetchMetricDefinitions: this.activeGateway.fetchMetricDefinitions,
      declarations: loaded.filters ?? [],
    });
    return { nextCandidateSession, finalizationController, capabilities, textBindings };
  }

  private createSessionTableController(loaded: Page): void {
    this.tableController = createTableController(
      loaded,
      (): PageSnapshotStream | null => this.stream,
      (): void => this.syncTableState(this.declarationPage ?? loaded),
      (): FilterValues => this.state.filterValues,
      this.candidateTimeContext,
      (): TableHierarchyInputs => ({
        gateway: this.activeGateway,
        filters: this.state.filterValues,
        params: this.state.pageParams,
        blocked: this.state.initializing
          ? this.state.declarations.map((filter): string => filter.id)
          : this.state.blockedFilters,
        displaySnapshot: this.deps.getDisplaySnapshot(),
        filterRevision: this.state.filterRevision,
      }),
      (): ValueSets | undefined => this.deps.getValueSets?.(),
    );
  }

  retryCandidates = (id: string): void => {
    const declaration = this.state.declarations.find((item): boolean => item.id === id);
    if (this.candidatesLoader && declaration?.type === 'dimension') {
      loadOneDimensionCandidates(
        this.createBindingHost(),
        this.candidatesLoader,
        declaration,
        this.state.filterValues,
        true,
      );
    }
  };

  /** Hot-switch locale: refetch non-inline sources and reload locale-keyed candidates while preserving filter selections. */
  notifyLocaleChange(): void {
    if (this.state.pageState.phase !== 'ready' || this.authInvalidated) {
      return;
    }
    this.stream?.refreshAllQueries?.();
    if (!this.candidatesLoader) {
      return;
    }
    const host = this.createBindingHost();
    for (const declaration of this.state.declarations) {
      if (declaration.type === 'dimension') {
        loadOneDimensionCandidates(
          host,
          this.candidatesLoader,
          declaration,
          this.state.filterValues,
          false,
        );
      }
    }
  }

  choosePendingPeriod = (filterId: string, choice: PendingPeriodChoice): void => {
    if (this.state.resolvedFinalizationDates || !this.filterState) {
      return;
    }
    this.publish({
      chosenPendingPeriods: new Map(this.state.chosenPendingPeriods).set(filterId, choice),
    });
    this.filterState.preparing(filterId, true);
  };

  writeDimension = (
    declaration: DimensionFilterDeclaration,
    values: string[],
    level?: string,
  ): void =>
    writeDimensionFilter(this.state.pageState, this.filterState, declaration, values, level);

  writeTimeRange = (filterId: string, range: TimeRangeValue | null): void =>
    writeTimeRangeFilter(
      this.state.pageState,
      this.state.declarations,
      this.filterState,
      filterId,
      range,
    );

  writeTimePoint = (filterId: string, granularity: 'month' | 'date', value: string | null): void =>
    writeTimePointFilter(
      this.state.pageState,
      this.state.declarations,
      this.filterState,
      filterId,
      granularity,
      value,
    );

  writeBoolean = (filterId: string, checked: boolean): void =>
    writeBooleanFilter(
      this.state.pageState,
      this.state.declarations,
      this.deps.getPresentation(),
      this.filterState,
      filterId,
      checked,
    );

  writeNumberRange = (filterId: string, range: NumberRangeValue | null): void =>
    writeNumberRangeFilter(this.state.pageState, this.filterState, filterId, range);

  writeSearch = (filterId: string, query: string): void =>
    writeSearchFilter(this.state.pageState, this.filterState, filterId, query);
}
