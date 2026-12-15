import {
  createFinalizationPreparation,
  type createSourceCandidateSession,
} from '@metriccanvas/data-execution/runtime';
import type { Page, TypedError } from '@metriccanvas/page';
import {
  type DimensionFilterDeclaration,
  type FilterDeclaration,
  filterGroupOptions,
  flattenPageComponents,
  IOC_REGION_FILTER_ID,
  type NavigationTarget,
  resolvePageCompatibility,
  usesIocRegion,
} from '@metriccanvas/page/internal';
import {
  createDimensionValuesLoader,
  createFilterState,
  type DimensionValuesSnapshots,
  type DisplaySnapshot,
  type ExecutionBootstrap,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
  orchestrate,
  type PageSnapshotStream,
  type RuntimeDataGateway,
} from '../../../runtime/src';
import { collectDataErrors } from '../data-error-events';
import { filterTextPage, periodFactPage } from '../filters/filter-text';
import {
  adaptSharedHeaderFilters,
  enrichSharedRegionParentDept,
  reconcileSharedHeaderCandidates,
  resolveRegionOfficeParentDept,
} from '../header-shared-adapt';
import {
  clearRemovedSamePageHeaderSlots,
  type HeaderSharedState,
  recordHeaderFilterValues,
} from '../header-shared-state';
import { initialFilterInputIssue } from '../filters/initial-filter-input';
import { officeNavigationTarget } from '../ioc-header/office-navigation';
import { pageFiltersReadOnly } from '../ioc-header/page-header';
import { discardPreparingData } from './preparation-blocked';
import type { RetainedScreenData } from '../component-dispatch/retained-screen-data';
import { classifyRuntimeError, warnRuntimeFallback } from '../runtime-errors';
import type { createTableController } from '../table/controller';
import { changedFilters } from '../filters/filter-changes';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import {
  type FilterCandidateContext,
  loadDimensionCandidates,
  loadSessionCandidates,
  publishCandidateReceipts,
  sourceFilterCandidates,
} from './filter-candidates';
import {
  decideFilterSearch,
  type FilterSearchTrigger,
  urlHasDeclaredFilterKeys,
} from './filter-search-policy';
import type { IocNavigationController, IocRegionSession } from './ioc-navigation-controller';
import {
  applyPendingPeriodsToFilterState,
  collectPendingInitialFilters,
  computePeriodFactDefaults,
  computePeriodFactKey,
  localFilterInitializationIssue,
  seedPendingInitialFilters,
} from './page-document-init';
import type { PageCapabilities, RuntimeFilterState, SurfaceLifecycleSnapshot } from './types';
import {
  initialSearchWithFinalization,
  readInitialFilterURL,
  type UrlParamSyncController,
} from './url-param-sync';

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

export interface PreparedSessionFilters {
  fromURL: Map<string, FilterValue>;
  pendingRegion: ReturnType<typeof readInitialFilterURL>['pendingRegion'];
  preparation: ReturnType<typeof createFinalizationPreparation>;
  localOptions: ReadonlyMap<string, readonly string[]>;
  initialFilters: FilterValues;
  finalizationDates: ReadonlyMap<string, string> | undefined;
  sharedSeededIds: Set<string>;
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

function publishFilterError(
  host: SessionBindingHost,
  emit: ((event: RuntimeViewEvent) => void) | undefined,
  error: TypedError,
): void {
  host.publish({ pageState: { phase: 'invalid', errors: [error] } });
  emit?.({ type: 'invalid', errors: [error] });
}

function failTimeInitialization(
  host: SessionBindingHost,
  mySession: number,
  signal: AbortSignal,
  emit: ((event: RuntimeViewEvent) => void) | undefined,
  cause?: unknown,
): void {
  if (!host.isSessionCurrent(mySession) || signal.aborted) {
    return;
  }
  publishFilterError(
    host,
    emit,
    classifyRuntimeError(cause, '/filters', '时间默认值或可信初始期间不符合声明精度和边界'),
  );
}

function resolveSharedInitialFilters(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  urlResult: ReturnType<typeof readInitialFilterURL>,
  localOptions: ReadonlyMap<string, readonly string[]>,
): { values: Map<string, FilterValue>; seededIds: Set<string> } {
  const { loaded, bootstrap } = ctx;
  const { fromURL, rollingInputs, pendingRegion } = urlResult;
  const explicitURLIds = new Set<string>([
    ...fromURL.keys(),
    ...(pendingRegion ? [IOC_REGION_FILTER_ID] : []),
  ]);
  host.setSessionExplicitURLFilterIds?.(explicitURLIds);
  const sharedState = host.getHeaderSharedState?.();
  if (!sharedState || bootstrap) {
    return { values: new Map<string, FilterValue>(), seededIds: new Set<string>() };
  }
  if (ctx.previousPageId === loaded.id) {
    if (ctx.previousExplicitURLIds) {
      clearRemovedSamePageHeaderSlots(
        sharedState,
        loaded,
        loaded.filters ?? [],
        ctx.previousExplicitURLIds,
        explicitURLIds,
      );
    }
    return { values: new Map<string, FilterValue>(), seededIds: new Set<string>() };
  }
  const excluded = new Set<string>([...explicitURLIds, ...rollingInputs]);
  return adaptSharedHeaderFilters(sharedState, loaded, loaded.filters ?? [], excluded, {
    clock: host.getState().candidateClock,
    localOptions,
  });
}

export async function prepareSessionFilters(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  paramDeclarations: NonNullable<Page['params']>,
): Promise<PreparedSessionFilters | undefined> {
  const { loaded, search, bootstrap, capabilities, textBindings, signal, mySession, emit } = ctx;
  const clock = host.getState().candidateClock;
  const inputMessage = initialFilterInputIssue(loaded, search, clock);
  if (inputMessage) {
    host.publish({ pageState: { phase: 'input-invalid', message: inputMessage } });
    emit?.({
      type: 'invalid',
      errors: [{ type: 'DATA_CONTEXT_ERROR', path: '/filters', message: inputMessage }],
    });
    return;
  }
  const urlEnabled =
    capabilities.filters && !paramDeclarations.some((p): boolean => !p.path && p.value !== undefined);
  let urlResult: ReturnType<typeof readInitialFilterURL>;
  try {
    urlResult = readInitialFilterURL(loaded, search, clock, urlEnabled, bootstrap);
  } catch (cause) {
    publishFilterError(
      host,
      emit,
      classifyRuntimeError(cause, '/filters', '时间模式URL必须为合法完整mode/from/to'),
    );
    return;
  }
  const { fromURL, rollingInputs, pendingRegion } = urlResult;
  const localOptions = filterGroupOptions(loaded);
  const localIssue = localFilterInitializationIssue(
    localOptions,
    fromURL,
    bootstrap,
    loaded.strictURLInputs === true,
  );
  if (localIssue) {
    publishFilterError(host, emit, localIssue);
    return;
  }
  const shared = resolveSharedInitialFilters(host, ctx, urlResult, localOptions);
  const explicit = bootstrap?.filters ?? new Map([...shared.values, ...fromURL]);
  const displaySnapshot = host.getDisplaySnapshot();
  const preparation = createFinalizationPreparation(
    loaded,
    host.getActiveGateway(),
    explicit,
    clock,
    signal,
    displaySnapshot,
    rollingInputs,
  );
  let fromDeclarations: Map<string, FilterValue>;
  try {
    const needsDefault = (filter: FilterDeclaration): boolean =>
      !fromURL.has(filter.id) &&
      !shared.seededIds.has(filter.id) &&
      !preparation.unresolved.has(filter.id) &&
      !(pendingRegion && filter.id === IOC_REGION_FILTER_ID);
    fromDeclarations = initialFilterValues(
      (loaded.filters ?? []).filter(needsDefault),
      clock,
      displaySnapshot,
      0,
      undefined,
      explicit,
    );
  } catch (cause) {
    failTimeInitialization(host, mySession, signal, emit, cause);
    return;
  }
  const immediateFilters = new Map([...fromDeclarations, ...preparation.immediate]);
  const officeRedirect = officeNavigationTarget(loaded, immediateFilters.get(IOC_REGION_FILTER_ID));
  host.publish({
    filterValues: immediateFilters,
    initialPeriodModes: preparation.periodModes,
    preparingFilters: [...preparation.unresolved],
  });
  host.createSessionTableController(loaded);
  if (!officeRedirect) {
    const readyPage = periodFactPage(
      filterTextPage(loaded, textBindings, immediateFilters, preparation.unresolved),
      displaySnapshot,
      0,
    );
    host.publish({ pageState: { phase: 'ready', page: readyPage, capabilities } });
  }
  return resolveInitialNavigation(host, ctx, officeRedirect, preparation, {
    defaults: bootstrap ? new Map() : fromDeclarations,
    urlResult,
    localOptions,
    sharedSeededIds: shared.seededIds,
  });
}

interface InitialNavigationSeed {
  defaults: Map<string, FilterValue>;
  urlResult: ReturnType<typeof readInitialFilterURL>;
  localOptions: ReadonlyMap<string, readonly string[]>;
  sharedSeededIds: Set<string>;
}

async function resolveInitialNavigation(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  redirect: NavigationTarget | undefined,
  preparation: ReturnType<typeof createFinalizationPreparation>,
  seed: InitialNavigationSeed,
): Promise<PreparedSessionFilters | undefined> {
  try {
    const finalizationDates = await (redirect && preparation.unresolved.size
      ? preparation.resolve()
      : preparation.initialDates());
    if (!host.isSessionCurrent(ctx.mySession) || host.isAuthInvalidated()) {
      return;
    }
    const restored = finalizationDates ? preparation.values(finalizationDates) : [];
    const initialFilters = new Map([...seed.defaults, ...restored, ...preparation.immediate]);
    if (redirect) {
      host.iocNav.navigateOffice(redirect, initialFilters, {
        replace: true,
        sourcePageId: ctx.loaded.id,
      });
      return;
    }
    host.publish({ resolvedFinalizationDates: finalizationDates });
    return {
      fromURL: seed.urlResult.fromURL,
      pendingRegion: seed.urlResult.pendingRegion,
      preparation,
      localOptions: seed.localOptions,
      initialFilters,
      finalizationDates,
      sharedSeededIds: seed.sharedSeededIds,
    };
  } catch (cause) {
    failTimeInitialization(host, ctx.mySession, ctx.signal, ctx.emit, cause);
    return;
  }
}

export function activateSessionFilterState(
  host: SessionBindingHost,
  loaded: Page,
  prepared: PreparedSessionFilters,
  emit: ((event: RuntimeViewEvent) => void) | undefined,
): RuntimeFilterState | undefined {
  let state: RuntimeFilterState;
  try {
    state = createFilterState(
      prepared.initialFilters,
      host.getState().declarations,
      prepared.localOptions,
      {
        unrestrictedFilterClear: resolvePageCompatibility(loaded).unrestrictedFilterClear,
        iocRegion: usesIocRegion(loaded),
        candidates: true,
        displayInputs: (): DisplaySnapshot | undefined => host.getDisplaySnapshot(),
        finalizationDates: (): ReadonlyMap<string, string> | undefined => host.getState().resolvedFinalizationDates,
        readOnly: (): boolean =>
          host.getFilterEditingReadOnly() === true ||
          pageFiltersReadOnly(host.getDeclarationPage() ?? loaded),
      },
    );
  } catch (cause) {
    const errors = [classifyRuntimeError(cause, '/filters', '筛选初始化值不符合声明或日期边界')];
    host.publish({ pageState: { phase: 'invalid', errors } });
    emit?.({ type: 'invalid', errors });
    return;
  }
  state.configurePage(loaded);
  for (const id of prepared.preparation.pending) {
    state.preparing(id, true);
  }
  if (prepared.pendingRegion) {
    state.preparing(IOC_REGION_FILTER_ID, true);
  }
  const sharedState = host.getHeaderSharedState?.();
  if (sharedState && prepared.fromURL.size > 0) {
    recordHeaderFilterValues(
      sharedState,
      loaded,
      host.getState().declarations,
      prepared.fromURL,
      new Set(prepared.fromURL.keys()),
    );
  }
  host.setFilterState(state);
  host.publish({ initializing: false });
  return state;
}

export function loadOneDimensionCandidates(
  host: SessionBindingHost,
  loader: ReturnType<typeof createDimensionValuesLoader>,
  declaration: DimensionFilterDeclaration,
  values: FilterValues,
  force: boolean,
): void {
  const state = host.getState();
  loadDimensionCandidates({
    loader,
    declaration,
    declarations: state.declarations,
    preparingFilters: state.preparingFilters,
    values,
    candidateContext: host.filterCandidateContext(),
    candidateSession: host.getCandidateSession(),
    force,
  });
}

interface SystemSyncScope {
  active: () => boolean;
  run: (fn: () => void) => void;
}

function createSystemSyncScope(): SystemSyncScope {
  let depth = 0;
  return {
    active: (): boolean => depth > 0,
    run(fn): void {
      depth++;
      try {
        fn();
      } finally {
        depth--;
      }
    },
  };
}

const EMPTY_FILTER_IDS: ReadonlySet<string> = new Set();

interface FilterSyncSession {
  readonly host: SessionBindingHost;
  readonly ctx: SessionRunContext;
  readonly state: RuntimeFilterState;
  readonly prepared: PreparedSessionFilters;
  readonly systemSync: SystemSyncScope;
  readonly systemAppliedIds: Set<string>;
}

function executeFilterSearch(binding: FilterSyncSession, trigger: FilterSearchTrigger): void {
  const current = binding.host.getState();
  binding.host.urlSync.applyFilterSearch(decideFilterSearch(trigger), {
    page: binding.ctx.loaded,
    declarations: current.declarations,
    preparingFilters: current.preparingFilters,
    state: binding.state,
    navigationAdapter: binding.ctx.navigationAdapter,
    emit: binding.ctx.emit,
  });
}

export function attachOrchestratorAndLoaders(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
): void {
  const binding: FilterSyncSession = {
    host,
    ctx,
    state,
    prepared,
    systemSync: createSystemSyncScope(),
    systemAppliedIds: new Set<string>(prepared.sharedSeededIds),
  };
  const regionSession = host.iocNav.createRegionSession(
    ctx.loaded,
    ctx.search,
    prepared.initialFilters,
    !!ctx.bootstrap,
    prepared.pendingRegion,
    prepared.preparation.pending,
  );
  const loadAll = (
    loader: ReturnType<typeof createDimensionValuesLoader>,
    values: FilterValues,
  ): void => {
    const current = host.getState();
    loadSessionCandidates({
      loader,
      declarations: current.declarations,
      preparingFilters: current.preparingFilters,
      values,
      localOptions: prepared.localOptions,
      waitingForRegionDefault: regionSession.waiting(),
      candidateContext: host.filterCandidateContext(),
      candidateSession: host.getCandidateSession(),
    });
  };
  const receiveCandidates = (next: DimensionValuesSnapshots): void => {
    const current = host.getState();
    const candidateContext = host.filterCandidateContext();
    publishCandidateReceipts(
      {
        declarations: current.declarations,
        localOptions: prepared.localOptions,
        values: current.filterValues,
        candidateContext,
      },
      next,
      state,
    );
    const sharedState = host.getHeaderSharedState?.();
    enrichSharedRegionParentDept(sharedState, current.filterValues, next);
    binding.systemSync.run((): void => {
      reconcileSharedHeaderCandidates({
        declarations: current.declarations,
        seededIds: prepared.sharedSeededIds,
        currentValues: current.filterValues,
        localOptions: prepared.localOptions,
        resolveCandidates: (declaration): ReturnType<typeof sourceFilterCandidates> =>
          sourceFilterCandidates(
            declaration,
            current.declarations,
            current.filterValues,
            next,
            candidateContext,
          ),
        state,
        sharedState,
        displaySnapshot: host.getDisplaySnapshot(),
        finalizationDates: prepared.finalizationDates,
      });
      regionSession.handleCandidates(
        next,
        state,
        host.getState().filterValues,
        current.declarations,
        host.filterCandidateContext(),
        (): void => {
          const loader = host.getCandidatesLoader();
          if (loader) {
            loadAll(loader, host.getState().filterValues);
          }
        },
      );
    });
  };

  subscribeFilterState(binding, regionSession, loadAll, receiveCandidates);
  const snapshot = host.getState();
  const initializedSearch = initialSearchWithFinalization(
    ctx.loaded,
    snapshot.declarations,
    snapshot.preparingFilters,
    state,
    prepared.preparation,
    ctx.search,
    ctx.navigationAdapter,
  );
  host.urlSync.setSessionSearch(initializedSearch);
  host.syncTableState(ctx.loaded);
  if (ctx.capabilities.filters && binding.systemAppliedIds.size > 0) {
    executeFilterSearch(binding, {
      kind: 'system-sync',
      changedIds: EMPTY_FILTER_IDS,
      systemAppliedIds: binding.systemAppliedIds,
      urlHasChangedKeys: false,
    });
  }
  host.publish({
    pageState: {
      phase: 'ready',
      page: periodFactPage(
        filterTextPage(
          ctx.loaded,
          ctx.textBindings,
          host.getState().filterValues,
          state.preparation(),
        ),
        host.getDisplaySnapshot(),
        state.revision,
      ),
      capabilities: ctx.capabilities,
    },
  });
  attachPageStream(host, ctx, state);
  attachFinalizationCompletion(host, ctx, state, prepared, binding.systemSync);
  attachPeriodFactsRefresher(host, state, prepared, ctx.mySession, binding.systemSync);
  if (ctx.capabilities.filters) {
    attachCandidatesLoader(host, ctx.mySession, receiveCandidates, loadAll);
  }
}

interface FilterStateChange {
  previous: FilterValues;
  values: FilterValues;
  changed: ReadonlySet<string>;
  revisionChanged: boolean;
}

function recordPendingRegionHeader(
  binding: FilterSyncSession,
  values: FilterValues,
  changed: ReadonlySet<string>,
): void {
  const sharedState = binding.host.getHeaderSharedState?.();
  if (!sharedState || !binding.prepared.pendingRegion || !changed.has(IOC_REGION_FILTER_ID)) {
    return;
  }
  const current = binding.host.getState();
  recordHeaderFilterValues(
    sharedState,
    binding.ctx.loaded,
    current.declarations,
    values,
    new Set([IOC_REGION_FILTER_ID]),
    (office): string | undefined => resolveRegionOfficeParentDept(current.dimensionCandidates, office),
  );
}

function syncPostFilterChange(binding: FilterSyncSession, change: FilterStateChange): void {
  const { host, ctx, systemSync, systemAppliedIds } = binding;
  if (!ctx.capabilities.filters) {
    return;
  }
  const isSystemSync = systemSync.active();
  if (change.changed.size > 0 && !isSystemSync) {
    systemAppliedIds.clear();
    handleUserFilterChange(binding, change.previous, change.values, change.changed);
    return;
  }
  if (change.changed.size === 0 && !change.revisionChanged) {
    return;
  }
  if (isSystemSync) {
    for (const id of change.changed) {
      systemAppliedIds.add(id);
    }
    recordPendingRegionHeader(binding, change.values, change.changed);
    const current = host.getState();
    executeFilterSearch(binding, {
      kind: 'system-sync',
      changedIds: change.changed,
      systemAppliedIds,
      urlHasChangedKeys: urlHasDeclaredFilterKeys(
        ctx.loaded,
        current.declarations,
        host.urlSync.getSessionSearch(),
        change.changed,
      ),
    });
    return;
  }
  executeFilterSearch(binding, { kind: 'revision-sync', systemAppliedIds });
}

function subscribeFilterState(
  binding: FilterSyncSession,
  regionSession: IocRegionSession,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
): void {
  const { host, ctx, state } = binding;
  let primed = false;
  host.addDisposer(
    state.subscribe((values): void => {
      const previous = host.getState().filterValues;
      const previousRevision = host.getState().filterRevision;
      regionSession.reconcileInitialization(previous, values, state);
      const preparing = [...state.preparation()];
      host.publish({
        filterValues: values,
        filterRevision: state.revision,
        candidateClock: state.clock(),
        blockedFilters: [...state.blocked()],
        confirmationFilters: [...state.confirmation()],
        preparingFilters: preparing,
      });
      discardPreparingData(
        ctx.loaded,
        preparing,
        values,
        host.getStream()?.getSourceProgram(),
        host.retainedScreenData,
      );
      host.cancelBlockedExports(ctx.loaded);
      const changed = changedFilters(previous, values);
      const revisionChanged = state.revision !== previousRevision;
      const loader = host.getCandidatesLoader();
      if (loader && changed.size) {
        loadAll(loader, values);
        receiveCandidates(host.getState().dimensionCandidates);
      }
      const presentationPage = periodFactPage(
        filterTextPage(ctx.loaded, ctx.textBindings, values, state.preparation()),
        host.getDisplaySnapshot(),
        state.revision,
      );
      host.publish({
        declarations: presentationPage.filters ?? [],
        pageState: { phase: 'ready', page: presentationPage, capabilities: ctx.capabilities },
      });
      if (primed) {
        syncPostFilterChange(binding, { previous, values, changed, revisionChanged });
      }
      primed = true;
      host.syncTableState(ctx.loaded);
    }),
  );
}

function handleUserFilterChange(
  binding: FilterSyncSession,
  previous: FilterValues,
  values: FilterValues,
  changed: ReadonlySet<string>,
): void {
  const { host, ctx, prepared } = binding;
  const current = host.getState();
  for (const id of changed) {
    prepared.sharedSeededIds.delete(id);
  }
  host.addSessionExplicitURLFilterIds?.(changed);
  const sharedState = host.getHeaderSharedState?.();
  if (sharedState) {
    recordHeaderFilterValues(
      sharedState,
      ctx.loaded,
      current.declarations,
      values,
      changed,
      (office): string | undefined => resolveRegionOfficeParentDept(current.dimensionCandidates, office),
    );
  }
  executeFilterSearch(binding, { kind: 'user-commit' });
  try {
    ctx.bootstrap?.recordFilters?.(values);
  } catch (cause) {
    warnRuntimeFallback('BOOTSTRAP_RECORD_FILTERS', '记录筛选快照失败（已忽略）', cause);
  }
  host.closeDetail(false);
  const tableController = host.getTableController();
  for (const component of flattenPageComponents({ sections: ctx.loaded.sections })) {
    if (component.type === 'table') {
      tableController?.reset(component, previous, values);
    }
  }
}

function attachPageStream(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
): void {
  const pageStream = orchestrate(
    ctx.loaded,
    host.getActiveGateway(),
    ctx.capabilities.filters ? state : undefined,
    ctx.revisionId !== undefined ? { pageRevisionId: ctx.revisionId } : undefined,
    ctx.bootstrap,
    {
      displayInputs: (): DisplaySnapshot | undefined => host.getDisplaySnapshot(),
      filterRevision: (): number => state.revision,
      clock: (): Date => state.clock(),
      getLocale: host.getLocale,
      candidateSession: ctx.nextCandidateSession,
    },
    host.getState().tabSelections,
  );
  host.setStream(pageStream);
  const emittedDataErrors = new Map<string, string>();
  host.addDisposer(
    pageStream.subscribe((next): void => {
      if (!host.isSessionCurrent(ctx.mySession)) {
        return;
      }
      host.publish({ snapshots: next });
      host.syncTableState(ctx.loaded);
      // 结构化查询错误上抛为嵌入事件,宿主按分类决定重试或重登(issue #51)。
      for (const event of collectDataErrors(emittedDataErrors, next)) {
        ctx.emit?.(event);
      }
    }),
  );
}

function attachFinalizationCompletion(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  systemSync: SystemSyncScope,
): void {
  void prepared.preparation
    .resolve()
    .then((dates): void => {
      if (!host.isSessionCurrent(ctx.mySession) || ctx.signal.aborted) {
        return;
      }
      prepared.finalizationDates = dates;
      const current = host.getState();
      host.publish({ resolvedFinalizationDates: dates, chosenPendingPeriods: new Map() });
      applyPendingPeriodsToFilterState(
        state,
        ctx.loaded,
        dates,
        current.chosenPendingPeriods,
        current.initialPeriodModes,
      );
      systemSync.run((): void => {
        state.completePreparation(prepared.preparation.values(dates, state.preparation()));
      });
      ctx.emit?.({ type: 'ready', pageId: ctx.loaded.id });
    })
    .catch((cause): void => {
      if (!host.isSessionCurrent(ctx.mySession) || ctx.signal.aborted) {
        return;
      }
      const errors: TypedError[] = [
        classifyRuntimeError(cause, '/filters', '定稿日期无法生成合法的时间默认值'),
      ];
      host.publish({ pageState: { phase: 'invalid', errors } });
      ctx.emit?.({ type: 'invalid', errors });
    });
}

function attachPeriodFactsRefresher(
  host: SessionBindingHost,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  mySession: number,
  systemSync: SystemSyncScope,
): void {
  const initialState = host.getState();
  const pendingInitial = collectPendingInitialFilters(
    initialState.declarations,
    initialState.filterValues,
    prepared.fromURL,
  );
  let periodKey = computePeriodFactKey(host.getDisplaySnapshot());
  host.setRefreshPeriodFactsHandler((next): void => {
    if (!host.isSessionCurrent(mySession)) {
      return;
    }
    const key = computePeriodFactKey(next);
    if (key === periodKey) {
      return;
    }
    periodKey = key;
    const current = host.getState();
    for (const declaration of current.declarations) {
      if (declaration.type === 'dimension' && declaration.candidateWindow) {
        state.candidate(declaration.id, 'loading');
      }
    }
    const defaults = computePeriodFactDefaults(
      current.declarations,
      host.getDisplaySnapshot(),
      state.revision,
      prepared.finalizationDates,
    );
    const seeded = seedPendingInitialFilters(pendingInitial, current.filterValues, defaults);
    if (seeded.size !== current.filterValues.size) {
      systemSync.run((): void => {
        state.commit({ type: 'initialize', values: seeded });
      });
    }
    state.refreshContext();
    const loader = host.getCandidatesLoader();
    if (!loader) {
      return;
    }
    const after = host.getState();
    for (const declaration of after.declarations) {
      if (declaration.type === 'dimension' && declaration.candidateWindow) {
        loadOneDimensionCandidates(host, loader, declaration, after.filterValues, false);
      }
    }
  });
  host.addDisposer((): void => host.setRefreshPeriodFactsHandler(undefined));
}

function attachCandidatesLoader(
  host: SessionBindingHost,
  mySession: number,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
): void {
  const loader = createDimensionValuesLoader(host.getActiveGateway(), host.getLocale);
  host.setCandidatesLoader(loader);
  host.addDisposer((): void => {
    loader.dispose();
    if (host.getCandidatesLoader() === loader) {
      host.setCandidatesLoader(null);
    }
  });
  host.addDisposer(
    loader.subscribe((next): void => {
      if (!host.isSessionCurrent(mySession)) {
        return;
      }
      host.publish({ dimensionCandidates: next });
      receiveCandidates(next);
    }),
  );
  loadAll(loader, host.getState().filterValues);
}
