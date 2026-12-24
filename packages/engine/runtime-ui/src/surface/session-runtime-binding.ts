import { canonicalizeJson, type Page, type TypedError } from '@metriccanvas/page';
import {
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
  type PageDataSnapshots,
} from '../../../runtime/src';
import { collectDataErrors } from '../data-error-events';
import { changedFilters } from '../filters/filter-changes';
import { filterTextPage, periodFactPage } from '../filters/filter-text';
import {
  enrichSharedRegionParentDept,
  reconcileSharedHeaderCandidates,
  resolveRegionOfficeParentDept,
} from '../header-shared-adapt';
import { recordHeaderFilterValues } from '../header-shared-state';
import { pageFiltersReadOnly } from '../ioc-header/page-header';
import { classifyRuntimeError, warnRuntimeFallback } from '../runtime-errors';
import type { RuntimeViewEvent } from '../types';
import {
  loadSessionCandidates,
  publishCandidateReceipts,
  readFilterCandidateContext,
  reloadSessionDimensionCandidates,
  sourceFilterCandidates,
} from './filter-candidates';
import {
  decideFilterSearch,
  type FilterSearchTrigger,
  urlHasDeclaredFilterKeys,
} from './filter-search-policy';
import {
  applyPendingPeriodsToFilterState,
  collectPendingInitialFilters,
  computePeriodFactDefaults,
  computePeriodFactKey,
  seedPendingInitialFilters,
} from './initial-state/period-defaults';
import type { PreparedSessionFilters } from './initial-state/prepare-filters';
import type { IocRegionSession } from './ioc-navigation-controller';
import { discardPreparingData } from './preparation-blocked';
import {
  type SessionBindingHost,
  type SessionRunContext,
  sessionCapabilities,
  sessionPage,
} from './session-context';
import type { RuntimeFilterState } from './types';
import { initialSearchWithFinalization } from './url-param-sync';

export function activateSessionFilterState(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  prepared: PreparedSessionFilters,
  emit?: (event: RuntimeViewEvent) => void,
): RuntimeFilterState | undefined {
  const loaded = sessionPage(ctx);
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
          pageFiltersReadOnly(ctx.session.declarationPage ?? loaded),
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
  const sharedState = host.getHeaderSharedState();
  if (prepared.fromURL.size > 0) {
    recordHeaderFilterValues(sharedState, loaded, {
      declarations: host.getState().declarations,
      values: prepared.fromURL,
      changedIds: new Set(prepared.fromURL.keys()),
    });
  }
  ctx.session.attachFilterState(state);
  host.publish({ initializing: false });
  return state;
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
    page: sessionPage(binding.ctx),
    declarations: current.declarations,
    preparingFilters: current.preparingFilters,
    state: binding.state,
    navigationAdapter: binding.ctx.session.navigationAdapter,
    emit: binding.ctx.session.emit,
  });
}

function createCandidateHandlers(
  binding: FilterSyncSession,
  regionSession: IocRegionSession,
): {
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void;
  receiveCandidates: (next: DimensionValuesSnapshots) => void;
} {
  const { host, ctx, state, prepared } = binding;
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
      candidateContext: readFilterCandidateContext(current, host.getDisplaySnapshot()),
      candidateSession: ctx.session.candidateSession,
    });
  };
  const receiveCandidates = (next: DimensionValuesSnapshots): void => {
    const current = host.getState();
    const candidateContext = readFilterCandidateContext(current, host.getDisplaySnapshot());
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
    const sharedState = host.getHeaderSharedState();
    enrichSharedRegionParentDept(current.filterValues, next, sharedState);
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
      regionSession.handleCandidates({
        next,
        state,
        filterValues: host.getState().filterValues,
        declarations: current.declarations,
        candidateContext: readFilterCandidateContext(host.getState(), host.getDisplaySnapshot()),
        reloadAllCandidates: (): void => {
          const loader = ctx.session.candidatesLoader;
          if (loader) {
            loadAll(loader, host.getState().filterValues);
          }
        },
      });
    });
  };
  return { loadAll, receiveCandidates };
}

export function attachOrchestratorAndLoaders(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
): void {
  const loaded = sessionPage(ctx);
  const capabilities = sessionCapabilities(ctx);
  const binding: FilterSyncSession = {
    host,
    ctx,
    state,
    prepared,
    systemSync: createSystemSyncScope(),
    systemAppliedIds: new Set<string>(prepared.sharedSeededIds),
  };
  const regionSession = host.iocNav.createRegionSession({
    loaded,
    search: ctx.search,
    initialFilters: prepared.initialFilters,
    restored: !!ctx.bootstrap,
    pendingRegion: prepared.pendingRegion,
    pendingPreparationIds: prepared.preparation.pending,
  });
  const { loadAll, receiveCandidates } = createCandidateHandlers(binding, regionSession);

  subscribeFilterState(binding, regionSession, loadAll, receiveCandidates);
  const snapshot = host.getState();
  const initializedSearch = initialSearchWithFinalization({
    page: loaded,
    declarations: snapshot.declarations,
    preparingFilters: snapshot.preparingFilters,
    state,
    preparation: prepared.preparation,
    search: ctx.search,
    navigationAdapter: ctx.session.navigationAdapter,
  });
  host.urlSync.setSessionSearch(initializedSearch);
  host.syncTableState(loaded);
  if (capabilities.filters && binding.systemAppliedIds.size > 0) {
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
          loaded,
          ctx.session.textBindings,
          host.getState().filterValues,
          state.preparation(),
        ),
        host.getDisplaySnapshot(),
        state.revision,
      ),
      capabilities,
    },
  });
  attachPageStream(host, ctx, state);
  attachFinalizationCompletion(host, ctx, state, prepared, binding.systemSync);
  attachPeriodFactsRefresher(host, ctx, state, prepared, binding.systemSync);
  if (capabilities.filters) {
    attachCandidatesLoader(host, ctx, receiveCandidates, loadAll);
  }
}

interface FilterStateChange {
  values: FilterValues;
  changed: ReadonlySet<string>;
  revisionChanged: boolean;
}

function recordPendingRegionHeader(
  binding: FilterSyncSession,
  values: FilterValues,
  changed: ReadonlySet<string>,
): void {
  const sharedState = binding.host.getHeaderSharedState();
  if (!binding.prepared.pendingRegion || !changed.has(IOC_REGION_FILTER_ID)) {
    return;
  }
  const current = binding.host.getState();
  recordHeaderFilterValues(sharedState, sessionPage(binding.ctx), {
    declarations: current.declarations,
    values,
    changedIds: new Set([IOC_REGION_FILTER_ID]),
    resolveRegionParentDept: (office): string | undefined =>
      resolveRegionOfficeParentDept(current.dimensionCandidates, office),
  });
}

function syncPostFilterChange(binding: FilterSyncSession, change: FilterStateChange): boolean {
  const { host, ctx, systemSync, systemAppliedIds } = binding;
  if (!sessionCapabilities(ctx).filters) {
    return false;
  }
  const isSystemSync = systemSync.active();
  if (change.changed.size > 0 && !isSystemSync) {
    systemAppliedIds.clear();
    handleUserFilterChange(binding, change.values, change.changed);
    return true;
  }
  if (change.changed.size === 0 && !change.revisionChanged) {
    return false;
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
        sessionPage(ctx),
        current.declarations,
        host.urlSync.getSessionSearch(),
        change.changed,
      ),
    });
    return false;
  }
  executeFilterSearch(binding, { kind: 'revision-sync', systemAppliedIds });
  return false;
}

function reconcileTablesAfterFilterUpdate(
  binding: FilterSyncSession,
  loaded: Page,
  changed: ReadonlySet<string>,
  revisionChanged: boolean,
  resetTables: boolean,
): void {
  const tableController = binding.ctx.session.tableController;
  if (!tableController) {
    return;
  }
  const needsCapture = tableController.reconcileFilterChange(loaded.sections, changed, {
    resetTables,
    revisionChanged,
  });
  if (needsCapture) {
    binding.host.syncTableState(loaded);
  }
}

function subscribeFilterState(
  binding: FilterSyncSession,
  regionSession: IocRegionSession,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
): void {
  const { host, ctx, state } = binding;
  let primed = false;
  ctx.session.addDisposer(
    state.subscribe((values): void => {
      const loaded = sessionPage(ctx);
      const capabilities = sessionCapabilities(ctx);
      const previous = host.getState().filterValues;
      const previousRevision = host.getState().filterRevision;
      const changed = changedFilters(previous, values, state);
      const revisionChanged = state.revision !== previousRevision;
      regionSession.reconcileInitialization(previous, values, state, changed);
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
        loaded,
        preparing,
        values,
        ctx.session.stream?.getSourceProgram(),
        host.retainedScreenData,
      );
      host.cancelBlockedExports(loaded);
      const loader = ctx.session.candidatesLoader;
      if (loader != null && changed.size) {
        loadAll(loader, values);
        receiveCandidates(host.getState().dimensionCandidates);
      }
      const presentationPage = periodFactPage(
        filterTextPage(loaded, ctx.session.textBindings, values, state.preparation()),
        host.getDisplaySnapshot(),
        state.revision,
      );
      host.publish({
        declarations: presentationPage.filters ?? [],
        pageState: { phase: 'ready', page: presentationPage, capabilities },
      });
      if (primed) {
        const didUserCommit = syncPostFilterChange(binding, {
          values,
          changed,
          revisionChanged,
        });
        reconcileTablesAfterFilterUpdate(binding, loaded, changed, revisionChanged, didUserCommit);
      }
      primed = true;
    }),
  );
}

function handleUserFilterChange(
  binding: FilterSyncSession,
  values: FilterValues,
  changed: ReadonlySet<string>,
): void {
  const { host, ctx, prepared } = binding;
  const loaded = sessionPage(ctx);
  const current = host.getState();
  for (const id of changed) {
    prepared.sharedSeededIds.delete(id);
  }
  host.updateExplicitURLFilterIds(changed, 'add');
  const sharedState = host.getHeaderSharedState();
  recordHeaderFilterValues(sharedState, loaded, {
    declarations: current.declarations,
    values,
    changedIds: changed,
    resolveRegionParentDept: (office): string | undefined =>
      resolveRegionOfficeParentDept(current.dimensionCandidates, office),
  });
  executeFilterSearch(binding, { kind: 'user-commit' });
  try {
    ctx.bootstrap?.recordFilters?.(values);
  } catch (cause) {
    warnRuntimeFallback('BOOTSTRAP_RECORD_FILTERS', '记录筛选快照失败（已忽略）', cause);
  }
  host.closeDetail(false);
}

function snapshotsChanged(
  next: PageDataSnapshots,
  previous?: PageDataSnapshots,
): boolean {
  if (!previous || previous.size !== next.size) {
    return true;
  }
  for (const [id, snap] of next) {
    const prev = previous.get(id);
    if (prev === snap) {
      continue;
    }
    if (!prev || prev.status !== snap.status) {
      return true;
    }
    if (snap.status === 'ready' && prev.status === 'ready') {
      if (prev.rows !== snap.rows || prev.totalCount !== snap.totalCount) {
        return true;
      }
      continue;
    }
    const bothEmpty = snap.status === 'empty' && prev.status === 'empty';
    const bothLoading = snap.status === 'loading' && prev.status === 'loading';
    if (bothEmpty || bothLoading) {
      continue;
    }
    return true;
  }
  return false;
}

function attachPageStream(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
): void {
  const loaded = sessionPage(ctx);
  const pageStream = orchestrate(
    loaded,
    ctx.session.gateway,
    sessionCapabilities(ctx).filters ? state : undefined,
    ctx.revisionId !== undefined ? { pageRevisionId: ctx.revisionId } : undefined,
    ctx.bootstrap,
    {
      dataInspector: host.getDataInspector?.(),
      displayInputs: (): DisplaySnapshot | undefined => host.getDisplaySnapshot(),
      filterRevision: (): number => state.revision,
      clock: (): Date => state.clock(),
      getLocale: host.getLocale,
      candidateSession: ctx.session.candidateSession,
    },
    host.getState().tabSelections,
  );
  ctx.session.attachStream(pageStream);
  const emittedDataErrors = new Map<string, string>();
  let previousSnapshots: PageDataSnapshots | undefined;
  let previousViewsKey: string | undefined;
  ctx.session.addDisposer(
    pageStream.subscribe((next): void => {
      if (!ctx.session.isCurrent()) {
        return;
      }
      const nextViewsKey = canonicalizeJson([...pageStream.captureViews().entries()]);
      const changed =
        snapshotsChanged(next, previousSnapshots) || nextViewsKey !== previousViewsKey;
      previousSnapshots = next;
      previousViewsKey = nextViewsKey;
      host.publish({ snapshots: next });
      if (changed) {
        host.syncTableState(sessionPage(ctx));
      }
      // 结构化查询错误上抛为嵌入事件,宿主按分类决定重试或重登(issue #51)。
      for (const event of collectDataErrors(emittedDataErrors, next)) {
        ctx.session.emit?.(event);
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
      if (!ctx.session.isCurrent() || ctx.session.signal.aborted) {
        return;
      }
      const loaded = sessionPage(ctx);
      prepared.finalizationDates = dates;
      const current = host.getState();
      host.publish({ resolvedFinalizationDates: dates, chosenPendingPeriods: new Map() });
      applyPendingPeriodsToFilterState(
        state,
        loaded,
        dates,
        current.chosenPendingPeriods,
        current.initialPeriodModes,
      );
      systemSync.run((): void => {
        state.completePreparation(prepared.preparation.values(dates, state.preparation()));
      });
      ctx.session.emit?.({ type: 'ready', pageId: loaded.id });
    })
    .catch((cause: unknown): void => {
      if (!ctx.session.isCurrent() || ctx.session.signal.aborted) {
        return;
      }
      const errors: TypedError[] = [
        classifyRuntimeError(cause, '/filters', '定稿日期无法生成合法的时间默认值'),
      ];
      host.publish({ pageState: { phase: 'invalid', errors } });
      ctx.session.emit?.({ type: 'invalid', errors });
    });
}

function attachPeriodFactsRefresher(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  state: RuntimeFilterState,
  prepared: PreparedSessionFilters,
  systemSync: SystemSyncScope,
): void {
  const initialState = host.getState();
  const pendingInitial = collectPendingInitialFilters(
    initialState.declarations,
    initialState.filterValues,
    prepared.fromURL,
  );
  let periodKey = computePeriodFactKey(host.getDisplaySnapshot());
  ctx.session.setRefreshPeriodFactsHandler((next): void => {
    if (!ctx.session.isCurrent()) {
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
    reloadSessionDimensionCandidates({
      state: host.getState(),
      displaySnapshot: host.getDisplaySnapshot(),
      candidateSession: ctx.session.candidateSession,
      loader: ctx.session.candidatesLoader,
      onlyCandidateWindow: true,
      force: false,
    });
  });
  ctx.session.addDisposer((): void => ctx.session.setRefreshPeriodFactsHandler(undefined));
}

function attachCandidatesLoader(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  receiveCandidates: (next: DimensionValuesSnapshots) => void,
  loadAll: (loader: ReturnType<typeof createDimensionValuesLoader>, values: FilterValues) => void,
): void {
  const loader = createDimensionValuesLoader(ctx.session.gateway, host.getLocale, host.getDataInspector);
  ctx.session.attachCandidatesLoader(loader);
  ctx.session.addDisposer((): void => {
    loader.dispose();
    if (ctx.session.candidatesLoader === loader) {
      ctx.session.attachCandidatesLoader(null);
    }
  });
  ctx.session.addDisposer(
    loader.subscribe((next): void => {
      if (!ctx.session.isCurrent()) {
        return;
      }
      host.publish({ dimensionCandidates: next });
      receiveCandidates(next);
    }),
  );
  loadAll(loader, host.getState().filterValues);
}
