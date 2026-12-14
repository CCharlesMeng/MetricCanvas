import {
  createFinalizationPreparation,
  type createSourceCandidateSession,
  preservedQueryError,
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
import { filterTextPage, periodFactPage } from '../filter-text';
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
import { initialFilterInputIssue } from '../initial-filter-input';
import { officeNavigationTarget } from '../ioc-header/office-navigation';
import { pageFiltersReadOnly } from '../ioc-header/page-header';
import { discardPreparingData } from '../preparation-blocked';
import type { RetainedScreenData } from '../retained-screen-data';
import { classifyRuntimeError, warnRuntimeFallback } from '../runtime-errors';
import type { createTableController } from '../table/controller';
import { changedFilters } from '../filter-state';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import {
  type FilterCandidateContext,
  loadDimensionCandidates,
  loadSessionCandidates,
  publishCandidateReceipts,
  sourceFilterCandidates,
} from './filter-candidates';
import type { IocNavigationController, IocRegionSession } from './ioc-navigation-controller';
import {
  applyPendingPeriodsToFilterState,
  collectPendingInitialFilters,
  computePeriodFactDefaults,
  computePeriodFactKey,
  localFilterInitializationIssue,
  seedPendingInitialFilters,
} from './page-document-init';
import type {
  PageCapabilities,
  RuntimeFilterState,
  SurfaceLifecycleSnapshot,
} from './types';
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
  if (
    !host.isSessionCurrent(mySession) ||
    signal.aborted ||
    preservedQueryError(cause).code === 'DQE_CANCELLED'
  ) {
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
  fromURL: Map<string, FilterValue>,
  rollingInputs: ReadonlySet<string>,
  pendingRegion: ReturnType<typeof readInitialFilterURL>['pendingRegion'],
  clock: Date,
  localOptions: ReadonlyMap<string, readonly string[]>,
): { values: Map<string, FilterValue>; seededIds: Set<string> } {
  const { loaded, bootstrap } = ctx;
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
    clock,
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
    emit?.({ type: 'invalid', errors: [{ type: 'DATA_CONTEXT_ERROR', path: '/filters', message: inputMessage }] });
    return;
  }
  const urlEnabled =
    capabilities.filters && !paramDeclarations.some((p) => !p.path && p.value !== undefined);
  let urlResult: ReturnType<typeof readInitialFilterURL>;
  try {
    urlResult = readInitialFilterURL(loaded, search, clock, urlEnabled, bootstrap);
  } catch (cause) {
    publishFilterError(host, emit, classifyRuntimeError(cause, '/filters', '时间模式URL必须为合法完整mode/from/to'));
    return;
  }
  const { fromURL, rollingInputs, pendingRegion } = urlResult;
  const localOptions = filterGroupOptions(loaded);
  const localIssue = localFilterInitializationIssue(localOptions, fromURL, bootstrap, loaded.strictURLInputs === true);
  if (localIssue) {
    publishFilterError(host, emit, localIssue);
    return;
  }
  const shared = resolveSharedInitialFilters(host, ctx, fromURL, rollingInputs, pendingRegion, clock, localOptions);
  const explicit = bootstrap?.filters ?? new Map([...shared.values, ...fromURL]);
  const displaySnapshot = host.getDisplaySnapshot();
  const preparation = createFinalizationPreparation(
    loaded, host.getActiveGateway(), explicit, clock, signal, displaySnapshot, rollingInputs,
  );
  let fromDeclarations: Map<string, FilterValue>;
  try {
    const needsDefault = (filter: FilterDeclaration) =>
      !fromURL.has(filter.id) && !shared.seededIds.has(filter.id) && !preparation.unresolved.has(filter.id) &&
      !(pendingRegion && filter.id === IOC_REGION_FILTER_ID);
    fromDeclarations = initialFilterValues(
      (loaded.filters ?? []).filter(needsDefault), clock, displaySnapshot, 0, undefined, explicit,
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
  return resolveInitialNavigation(
    host, ctx, officeRedirect, preparation, bootstrap ? new Map() : fromDeclarations, fromURL, pendingRegion, localOptions, shared.seededIds,
  );
}

async function resolveInitialNavigation(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  redirect: NavigationTarget | undefined,
  preparation: ReturnType<typeof createFinalizationPreparation>,
  defaults: Map<string, FilterValue>,
  fromURL: Map<string, FilterValue>,
  pendingRegion: ReturnType<typeof readInitialFilterURL>['pendingRegion'],
  localOptions: ReadonlyMap<string, readonly string[]>,
  sharedSeededIds: Set<string>,
): Promise<PreparedSessionFilters | undefined> {
  try {
    const finalizationDates = await (redirect && preparation.unresolved.size
      ? preparation.resolve()
      : preparation.initialDates());
    if (!host.isSessionCurrent(ctx.mySession) || host.isAuthInvalidated()) return;
    const restored = finalizationDates ? preparation.values(finalizationDates) : [];
    const initialFilters = new Map([...defaults, ...restored, ...preparation.immediate]);
    if (redirect) {
      host.iocNav.navigateOffice(redirect, initialFilters, {
        replace: true,
        sourcePageId: ctx.loaded.id,
      });
      return;
    }
    host.publish({ resolvedFinalizationDates: finalizationDates });
    return {
      fromURL,
      pendingRegion,
      preparation,
      localOptions,
      initialFilters,
      finalizationDates,
      sharedSeededIds,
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
    state = createFilterState(prepared.initialFilters, host.getState().declarations, prepared.localOptions, {
      unrestrictedFilterClear: resolvePageCompatibility(loaded).unrestrictedFilterClear,
      iocRegion: usesIocRegion(loaded),
      candidates: true,
      displayInputs: () => host.getDisplaySnapshot(),
      finalizationDates: () => host.getState().resolvedFinalizationDates,
      readOnly: () =>
        host.getFilterEditingReadOnly() === true ||
        pageFiltersReadOnly(host.getDeclarationPage() ?? loaded),
    });
  } catch (cause) {
    const errors = [classifyRuntimeError(cause, '/filters', '筛选初始化值不符合声明或日期边界')];
    host.publish({ pageState: { phase: 'invalid', errors } });
    emit?.({ type: 'invalid', errors });
    return;
  }
  state.configurePage(loaded);
  for (const id of prepared.preparation.pending) state.preparing(id, true);
  if (prepared.pendingRegion) state.preparing(IOC_REGION_FILTER_ID, true);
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
    active: () => depth > 0,
    run(fn) {
      depth++;
      try {
        fn();
      } finally {
        depth--;
      }
    },
  };
}

export function attachOrchestratorAndLoaders(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
): void {
  const systemSync = createSystemSyncScope();
  const systemAppliedIds = new Set<string>(prepared.sharedSeededIds);
  const regionSession = host.iocNav.createRegionSession(
    ctx.loaded,
    ctx.search,
    prepared.initialFilters,
    !!ctx.bootstrap,
    prepared.pendingRegion,
    prepared.preparation.pending,
  );
  const loadAll = (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => {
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
  const receiveCandidates = (next: DimensionValuesSnapshots) => {
    const current = host.getState();
    const candidateContext = host.filterCandidateContext();
    publishCandidateReceipts(
      current.declarations,
      prepared.localOptions,
      current.filterValues,
      next,
      candidateContext,
      state,
    );
    const sharedState = host.getHeaderSharedState?.();
    enrichSharedRegionParentDept(sharedState, current.filterValues, next);
    systemSync.run(() => {
      reconcileSharedHeaderCandidates({
        declarations: current.declarations,
        seededIds: prepared.sharedSeededIds,
        currentValues: current.filterValues,
        localOptions: prepared.localOptions,
        resolveCandidates: (declaration) =>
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
        () => {
          const loader = host.getCandidatesLoader();
          if (loader) loadAll(loader, host.getState().filterValues);
        },
      );
    });
  };

  subscribeFilterState(
    host,
    ctx,
    state,
    prepared,
    regionSession,
    loadAll,
    receiveCandidates,
    systemSync,
    systemAppliedIds,
  );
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
  if (ctx.capabilities.filters && systemAppliedIds.size > 0) {
    host.urlSync.syncFilterSearch(
      ctx.loaded,
      snapshot.declarations,
      snapshot.preparingFilters,
      state,
      ctx.navigationAdapter,
      ctx.emit,
      false,
      new Set(),
      true,
      systemAppliedIds,
    );
  }
  host.publish({
    pageState: {
      phase: 'ready',
      page: periodFactPage(
        filterTextPage(ctx.loaded, ctx.textBindings, host.getState().filterValues, state.preparation()),
        host.getDisplaySnapshot(),
        state.revision,
      ),
      capabilities: ctx.capabilities,
    },
  });
  attachPageStream(host, ctx, state);
  attachFinalizationCompletion(host, ctx, state, prepared, systemSync);
  attachPeriodFactsRefresher(host, state, prepared, ctx.mySession, systemSync);
  if (ctx.capabilities.filters) attachCandidatesLoader(host, ctx.mySession, receiveCandidates, loadAll);
}

function syncPostFilterChange(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  previous: FilterValues,
  values: FilterValues,
  changed: ReadonlySet<string>,
  revisionChanged: boolean,
  isSystemSync: boolean,
  systemAppliedIds: Set<string>,
): void {
  if (!ctx.capabilities.filters) return;
  if (changed.size > 0 && !isSystemSync) {
    systemAppliedIds.clear();
    handleUserFilterChange(host, ctx, state, prepared, previous, values, changed);
    return;
  }
  if (changed.size > 0 || revisionChanged) {
    if (isSystemSync) {
      for (const id of changed) systemAppliedIds.add(id);
    }
    const current = host.getState();
    const sharedState = host.getHeaderSharedState?.();
    if (sharedState && prepared.pendingRegion && changed.has(IOC_REGION_FILTER_ID)) {
      recordHeaderFilterValues(
        sharedState,
        ctx.loaded,
        current.declarations,
        values,
        new Set([IOC_REGION_FILTER_ID]),
        (office) => resolveRegionOfficeParentDept(current.dimensionCandidates, office),
      );
    }
    host.urlSync.syncFilterSearch(
      ctx.loaded,
      current.declarations,
      current.preparingFilters,
      state,
      ctx.navigationAdapter,
      ctx.emit,
      false,
      changed,
      isSystemSync,
      systemAppliedIds,
    );
  }
}

function subscribeFilterState(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  regionSession: IocRegionSession,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
  systemSync: SystemSyncScope,
  systemAppliedIds: Set<string>,
): void {
  let primed = false;
  host.addDisposer(
    state.subscribe((values) => {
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
        syncPostFilterChange(
          host,
          ctx,
          state,
          prepared,
          previous,
          values,
          changed,
          revisionChanged,
          systemSync.active(),
          systemAppliedIds,
        );
      }
      primed = true;
      host.syncTableState(ctx.loaded);
    }),
  );
}

function handleUserFilterChange(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  previous: FilterValues,
  values: FilterValues,
  changed: ReadonlySet<string>,
): void {
  const current = host.getState();
  for (const id of changed) prepared.sharedSeededIds.delete(id);
  host.addSessionExplicitURLFilterIds?.(changed);
  const sharedState = host.getHeaderSharedState?.();
  if (sharedState) {
    recordHeaderFilterValues(
      sharedState,
      ctx.loaded,
      current.declarations,
      values,
      changed,
      (office) => resolveRegionOfficeParentDept(current.dimensionCandidates, office),
    );
  }
  host.urlSync.syncFilterSearch(
    ctx.loaded,
    current.declarations,
    current.preparingFilters,
    state,
    ctx.navigationAdapter,
    ctx.emit,
  );
  try {
    ctx.bootstrap?.recordFilters?.(values);
  } catch (cause) {
    warnRuntimeFallback('BOOTSTRAP_RECORD_FILTERS', '记录筛选快照失败（已忽略）', cause);
  }
  host.closeDetail(false);
  const tableController = host.getTableController();
  for (const component of flattenPageComponents({ sections: ctx.loaded.sections })) {
    if (component.type === 'table') tableController?.reset(component, previous, values);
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
      displayInputs: () => host.getDisplaySnapshot(),
      filterRevision: () => state.revision,
      clock: () => state.clock(),
      getLocale: host.getLocale,
      candidateSession: ctx.nextCandidateSession,
    },
    host.getState().tabSelections,
  );
  host.setStream(pageStream);
  const emittedDataErrors = new Map<string, string>();
  host.addDisposer(
    pageStream.subscribe((next) => {
      if (!host.isSessionCurrent(ctx.mySession)) return;
      host.publish({ snapshots: next });
      host.syncTableState(ctx.loaded);
      // 结构化查询错误上抛为嵌入事件,宿主按分类决定重试或重登(issue #51)。
      for (const event of collectDataErrors(emittedDataErrors, next)) ctx.emit?.(event);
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
    .then((dates) => {
      if (!host.isSessionCurrent(ctx.mySession) || ctx.signal.aborted) return;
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
      systemSync.run(() => {
        state.completePreparation(prepared.preparation.values(dates, state.preparation()));
      });
      ctx.emit?.({ type: 'ready', pageId: ctx.loaded.id });
    })
    .catch((cause) => {
      if (
        !host.isSessionCurrent(ctx.mySession) ||
        ctx.signal.aborted ||
        preservedQueryError(cause).code === 'DQE_CANCELLED'
      ) {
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
  host.setRefreshPeriodFactsHandler((next) => {
    if (!host.isSessionCurrent(mySession)) return;
    const key = computePeriodFactKey(next);
    if (key === periodKey) return;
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
      systemSync.run(() => {
        state.commit({ type: 'initialize', values: seeded });
      });
    }
    state.refreshContext();
    const loader = host.getCandidatesLoader();
    if (!loader) return;
    const after = host.getState();
    for (const declaration of after.declarations) {
      if (declaration.type === 'dimension' && declaration.candidateWindow) {
        loadOneDimensionCandidates(host, loader, declaration, after.filterValues, false);
      }
    }
  });
  host.addDisposer(() => host.setRefreshPeriodFactsHandler(undefined));
}

function attachCandidatesLoader(
  host: SessionBindingHost,
  mySession: number,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
): void {
  const loader = createDimensionValuesLoader(host.getActiveGateway(), host.getLocale);
  host.setCandidatesLoader(loader);
  host.addDisposer(() => {
    loader.dispose();
    if (host.getCandidatesLoader() === loader) host.setCandidatesLoader(null);
  });
  host.addDisposer(
    loader.subscribe((next) => {
      if (!host.isSessionCurrent(mySession)) return;
      host.publish({ dimensionCandidates: next });
      receiveCandidates(next);
    }),
  );
  loadAll(loader, host.getState().filterValues);
}
