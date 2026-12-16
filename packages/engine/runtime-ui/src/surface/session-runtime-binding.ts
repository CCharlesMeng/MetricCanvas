import type { Page, TypedError } from '@metriccanvas/page';
import {
  type DimensionFilterDeclaration,
  flattenPageComponents,
  IOC_REGION_FILTER_ID,
  resolvePageCompatibility,
  usesIocRegion,
} from '@metriccanvas/page/internal';
import {
  createDimensionValuesLoader,
  createFilterState,
  type DimensionValuesSnapshots,
  type DisplaySnapshot,
  type FilterValues,
  orchestrate,
} from '../../../runtime/src';
import { collectDataErrors } from '../data-error-events';
import { filterTextPage, periodFactPage } from '../filters/filter-text';
import {
  enrichSharedRegionParentDept,
  reconcileSharedHeaderCandidates,
  resolveRegionOfficeParentDept,
} from '../header-shared-adapt';
import { recordHeaderFilterValues } from '../header-shared-state';
import { pageFiltersReadOnly } from '../ioc-header/page-header';
import { discardPreparingData } from './preparation-blocked';
import { classifyRuntimeError, warnRuntimeFallback } from '../runtime-errors';
import { changedFilters } from '../filters/filter-changes';
import type { RuntimeViewEvent } from '../types';
import {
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
import type { IocRegionSession } from './ioc-navigation-controller';
import {
  applyPendingPeriodsToFilterState,
  collectPendingInitialFilters,
  computePeriodFactDefaults,
  computePeriodFactKey,
  seedPendingInitialFilters,
} from './initial-state/period-defaults';
import type { RuntimeFilterState } from './types';
import type { PreparedSessionFilters } from './initial-state/prepare-filters';
import type { SessionBindingHost, SessionRunContext } from './session-context';
import { initialSearchWithFinalization } from './url-param-sync';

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
        finalizationDates: (): ReadonlyMap<string, string> | undefined =>
          host.getState().resolvedFinalizationDates,
        readOnly: (): boolean =>
          host.getFilterEditingReadOnly() === true ||
          pageFiltersReadOnly(host.getDeclarationPage() ?? loaded),
      },
    );
  } catch (cause) {
    const errors = [classifyRuntimeError(cause, '/filters', '筛选初始化值不符合声明或日期边界')];
    host.publish({ pageState: { phase: 'invalid', errors } });
    emit?.({ type: 'invalid', errors });
    return undefined;
  }
  state.configurePage(loaded);
  for (const id of prepared.preparation.pending) {
    state.preparing(id, true);
  }
  if (prepared.pendingRegion) {
    state.preparing(IOC_REGION_FILTER_ID, true);
  }
  const sharedState = host.getHeaderSharedState?.();
  if (sharedState != null && prepared.fromURL.size > 0) {
    recordHeaderFilterValues(sharedState, loaded, {
      declarations: host.getState().declarations,
      values: prepared.fromURL,
      changedIds: new Set(prepared.fromURL.keys()),
    });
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
  recordHeaderFilterValues(sharedState, binding.ctx.loaded, {
    declarations: current.declarations,
    values,
    changedIds: new Set([IOC_REGION_FILTER_ID]),
    resolveRegionParentDept: (office): string | undefined =>
      resolveRegionOfficeParentDept(current.dimensionCandidates, office),
  });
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
      if (loader != null && changed.size) {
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
    recordHeaderFilterValues(sharedState, ctx.loaded, {
      declarations: current.declarations,
      values,
      changedIds: changed,
      resolveRegionParentDept: (office): string | undefined =>
        resolveRegionOfficeParentDept(current.dimensionCandidates, office),
    });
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
    .catch((cause: unknown): void => {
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
