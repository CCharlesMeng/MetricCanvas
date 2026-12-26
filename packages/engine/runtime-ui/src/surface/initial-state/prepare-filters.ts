import { createFinalizationPreparation } from '@metriccanvas/data-execution/runtime';
import type { Page, TypedError } from '@metriccanvas/page';
import {
  type FilterDeclaration,
  filterGroupOptions,
  optionalFilterGroupIds,
  IOC_REGION_FILTER_ID,
  type NavigationTarget,
} from '@metriccanvas/page/internal';
import { type FilterValue, type FilterValues, initialFilterValues } from '../../../../runtime/src';
import { filterTextPage, periodFactPage } from '../../filters/filter-text';
import { adaptSharedHeaderFilters } from '../../header-shared-adapt';
import { clearRemovedSamePageHeaderSlots } from '../../header-shared-state';
import { officeNavigationTarget } from '../../ioc-header/office-navigation';
import { classifyRuntimeError } from '../../runtime-errors';
import type { RuntimeViewEvent } from '../../types';
import {
  type SessionBindingHost,
  type SessionRunContext,
  sessionCapabilities,
  sessionPage,
} from '../session-context';
import { readInitialFilterURL } from '../url-param-sync';
import { initialFilterInputIssue, localFilterInitializationIssue } from './filter-input';

export interface PreparedSessionFilters {
  fromURL: Map<string, FilterValue>;
  pendingRegion: ReturnType<typeof readInitialFilterURL>['pendingRegion'];
  preparation: ReturnType<typeof createFinalizationPreparation>;
  localOptions: ReadonlyMap<string, readonly string[]>;
  initialFilters: FilterValues;
  finalizationDates?: ReadonlyMap<string, string>;
  sharedSeededIds: Set<string>;
}

function publishFilterError(
  host: SessionBindingHost,
  error: TypedError,
  emit?: (event: RuntimeViewEvent) => void,
): void {
  host.publish({ pageState: { phase: 'invalid', errors: [error] } });
  emit?.({ type: 'invalid', errors: [error] });
}

function failTimeInitialization(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  cause?: unknown,
): void {
  if (!ctx.session.isCurrent() || ctx.session.signal.aborted) {
    return;
  }
  publishFilterError(
    host,
    classifyRuntimeError(cause, '/filters', '时间默认值或可信初始期间不符合声明精度和边界'),
    ctx.session.emit,
  );
}

function resolveSharedInitialFilters(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  urlResult: ReturnType<typeof readInitialFilterURL>,
  localOptions: ReadonlyMap<string, readonly string[]>,
): { values: Map<string, FilterValue>; seededIds: Set<string> } {
  const loaded = sessionPage(ctx);
  const { bootstrap } = ctx;
  const { fromURL, rollingInputs, pendingRegion } = urlResult;
  const explicitURLIds = new Set<string>([
    ...fromURL.keys(),
    ...(pendingRegion ? [IOC_REGION_FILTER_ID] : []),
  ]);
  host.updateExplicitURLFilterIds(explicitURLIds, 'replace');
  const sharedState = host.getHeaderSharedState();
  if (bootstrap != null) {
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

interface ValidatedInitialURL {
  urlResult: ReturnType<typeof readInitialFilterURL>;
  localOptions: ReadonlyMap<string, readonly string[]>;
}

function readAndValidateInitialURL(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  paramDeclarations: NonNullable<Page['params']>,
  clock: Date,
): ValidatedInitialURL | undefined {
  const loaded = sessionPage(ctx);
  const capabilities = sessionCapabilities(ctx);
  const { search, bootstrap, session } = ctx;
  const emit = session.emit;
  const inputMessage = initialFilterInputIssue(loaded, search, clock);
  if (inputMessage) {
    host.publish({ pageState: { phase: 'input-invalid', message: inputMessage } });
    emit?.({
      type: 'invalid',
      errors: [{ type: 'DATA_CONTEXT_ERROR', path: '/filters', message: inputMessage }],
    });
    return undefined;
  }
  const urlEnabled =
    capabilities.filters &&
    !paramDeclarations.some((p): boolean => !p.path && p.value !== undefined);
  let urlResult: ReturnType<typeof readInitialFilterURL>;
  try {
    urlResult = readInitialFilterURL(loaded, search, clock, urlEnabled, bootstrap);
  } catch (cause) {
    publishFilterError(
      host,
      classifyRuntimeError(cause, '/filters', '时间模式URL必须为合法完整mode/from/to'),
      emit,
    );
    return undefined;
  }
  const localOptions = filterGroupOptions(loaded);
  const localIssue = localFilterInitializationIssue(
    localOptions,
    urlResult.fromURL,
    bootstrap,
    loaded.strictURLInputs === true,
    optionalFilterGroupIds(loaded),
  );
  if (localIssue) {
    publishFilterError(host, localIssue, emit);
    return undefined;
  }
  return { urlResult, localOptions };
}

export async function prepareSessionFilters(
  host: SessionBindingHost,
  ctx: SessionRunContext,
  paramDeclarations: NonNullable<Page['params']>,
): Promise<PreparedSessionFilters | undefined> {
  const loaded = sessionPage(ctx);
  const capabilities = sessionCapabilities(ctx);
  const { bootstrap, session } = ctx;
  const clock = host.getState().candidateClock;
  const validated = readAndValidateInitialURL(host, ctx, paramDeclarations, clock);
  if (!validated) {
    return undefined;
  }
  const { urlResult, localOptions } = validated;
  const { fromURL, rollingInputs, pendingRegion } = urlResult;
  const shared = resolveSharedInitialFilters(host, ctx, urlResult, localOptions);
  const explicit = bootstrap?.filters ?? new Map([...shared.values, ...fromURL]);
  const displaySnapshot = host.getDisplaySnapshot();
  const preparation = createFinalizationPreparation(
    loaded,
    session.gateway,
    explicit,
    clock,
    session.signal,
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
    failTimeInitialization(host, ctx, cause);
    return undefined;
  }
  const immediateFilters = new Map([...fromDeclarations, ...preparation.immediate]);
  const officeRedirect = officeNavigationTarget(loaded, immediateFilters.get(IOC_REGION_FILTER_ID));
  host.publish({
    filterValues: immediateFilters,
    initialPeriodModes: preparation.periodModes,
    preparingFilters: [...preparation.unresolved],
  });
  host.initTableController(loaded);
  if (!officeRedirect) {
    const readyPage = periodFactPage(
      filterTextPage(loaded, session.textBindings, immediateFilters, preparation.unresolved),
      displaySnapshot,
      0,
    );
    host.publish({ pageState: { phase: 'ready', page: readyPage, capabilities } });
  }
  return resolveInitialNavigation(
    host,
    ctx,
    preparation,
    {
      defaults: bootstrap ? new Map() : fromDeclarations,
      urlResult,
      localOptions,
      sharedSeededIds: shared.seededIds,
    },
    officeRedirect,
  );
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
  preparation: ReturnType<typeof createFinalizationPreparation>,
  seed: InitialNavigationSeed,
  redirect?: NavigationTarget,
): Promise<PreparedSessionFilters | undefined> {
  try {
    const finalizationDates = await (redirect != null && preparation.unresolved.size
      ? preparation.resolve()
      : preparation.initialDates());
    if (!ctx.session.isCurrent()) {
      return undefined;
    }
    const restored = finalizationDates ? preparation.values(finalizationDates) : [];
    const initialFilters = new Map([...seed.defaults, ...restored, ...preparation.immediate]);
    if (redirect) {
      host.iocNav.navigateOffice(redirect, initialFilters, {
        replace: true,
        sourcePageId: sessionPage(ctx).id,
      });
      return undefined;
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
    failTimeInitialization(host, ctx, cause);
    return undefined;
  }
}
