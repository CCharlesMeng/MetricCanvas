import {
  canonicalizeJson,
  cascadeSourceIds,
  conditionSourceIds,
  type DisplayInputsSnapshot,
  finalizationName,
  flattenPageComponents,
  hasHeaderDefaults,
  hasPeriodQueryDefault,
  IOC_KEY_OFFICE_FILTER_IDS,
  IOC_REGION_FILTER_ID,
  isPagedJoinQuery,
  isUnrestrictedIocRegion,
  normalizeTableSelectView,
  overriddenFilterIds,
  type Page,
  type PagedJoinDataSource,
  type QueryDataSource,
  reconcilePagedJoinView,
  requiresQueryContext,
  requiresTimeValidation,
  sourceFilterIds,
  type TableComponent,
  type TableQueryView,
  tableDefaultsRemote,
} from '@metriccanvas/page/internal';
import { createCandidateValidator } from '../candidates/candidate-validation';
import { debugWarn } from '../debug-warnings';
import { compilePagedJoin } from '../paged-join/plan';
import { clearRecordJoinCache } from '../paged-join/records-reader';
import { createUnionReader } from '../paged-union/execute';
import {
  applyConditionalDimensionDefaults,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
} from '../query/filter-values';
import { createQueryRunner } from '../query-runner';
import { compileSources } from './compiler';
import { reusableInitialSnapshot } from './range-policy';
import { createTableSlotSearchReader } from './slot-search';
import { automaticQueryPageSize } from './table-pagination';
import type { CoreSourceProgramConfig, ProgramState, SourceRead } from './types';

function requiresFreshTime(
  filter: NonNullable<Page['filters']>[number] | undefined,
  reuse: boolean,
): boolean {
  return (
    !!reuse &&
    !!filter &&
    (filter.type === 'timeRange' || filter.type === 'timePoint') &&
    requiresTimeValidation(filter)
  );
}

function dynamicPeriodDefault(filter: NonNullable<Page['filters']>[number] | undefined): boolean {
  if (filter != null && finalizationName(filter)) {
    return true;
  }
  if (filter?.type !== 'timeRange' || filter.display !== 'period') {
    return false;
  }
  if (!filter.default || typeof filter.default !== 'object' || !('mode' in filter.default)) {
    return false;
  }
  return (
    filter.default.mode === 'last12Months' || !('value' in filter.default) || !filter.default.value
  );
}

function buildDefaultFilterValues(
  page: Page,
  config: CoreSourceProgramConfig,
): Map<string, FilterValue> {
  const defaults = new Map<string, FilterValue>();
  const defaultNow = config.now ?? config.clock?.() ?? new Date();
  const defaultInputs = config.displayInputs?.();
  const defaultRevision = config.filterRevision?.();
  for (const filter of page.filters ?? []) {
    try {
      for (const [id, value] of initialFilterValues(
        [filter],
        defaultNow,
        defaultInputs,
        defaultRevision,
      )) {
        defaults.set(id, value);
      }
    } catch (cause) {
      /* An unavailable dynamic default cannot override an explicit valid selection. */
      debugWarn('[MetricCanvas][SOURCE_PROGRAM] 跳过暂不可用的动态筛选默认值', {
        filterId: filter.id,
        cause,
      });
    }
  }
  applyConditionalDimensionDefaults(page.filters ?? [], defaults);
  return defaults;
}

function isOverridesSource(state: ProgramState, id: string, values: FilterValues): boolean {
  if (state.native.active(id, values)) {
    return true;
  }
  const overridden = overriddenFilterIds(state.page.filters ?? [], values);
  // Authorized membership may change independently of the page's declared defaults.
  for (const key of IOC_KEY_OFFICE_FILTER_IDS) {
    const value = values.get(key);
    if (value?.type === 'boolean' && value.value === true) {
      overridden.add(key);
    }
  }
  if (isUnrestrictedIocRegion(state.page, IOC_REGION_FILTER_ID, values.get(IOC_REGION_FILTER_ID))) {
    overridden.add(IOC_REGION_FILTER_ID);
  }
  return [...conditionSourceIds(state.page, id)].some(
    (key): boolean =>
      state.defaultPeriodSources.has(key) ||
      sourceFilterIds(state.page.dataSources[key]).some((filterId): boolean => overridden.has(filterId)),
  );
}

function hasDefaultConditions(
  state: ProgramState,
  id: string,
  values: FilterValues,
  reuse = true,
): boolean {
  if (reuse && (state.unsafeInitials.has(id) || state.overridesSource(id, values))) {
    return false;
  }
  const dependencyIds = [...conditionSourceIds(state.page, id)];
  if (
    reuse &&
    dependencyIds.some((key): boolean => {
      const source = state.page.dataSources[key];
      return (
        source?.source.type === 'query' &&
        requiresQueryContext(source.source.query, state.page.filters)
      );
    })
  ) {
    return false;
  }
  const filters = new Set(
    dependencyIds.flatMap((key): string[] => sourceFilterIds(state.page.dataSources[key])),
  );
  return [...filters].every((filterId): boolean => {
    const filter = state.page.filters?.find((item): boolean => item.id === filterId);
    if (requiresFreshTime(filter, reuse) || dynamicPeriodDefault(filter)) {
      return false;
    }
    return (
      canonicalizeJson(values.get(filterId) ?? null) ===
      canonicalizeJson(state.defaults.get(filterId) ?? null)
    );
  });
}

function resolveSourceReadScope(
  state: ProgramState,
  freshness: SourceRead['freshness'],
  inputs: DisplayInputsSnapshot | undefined,
): string {
  const activeLocale = state.config.getLocale?.() ?? state.config.diagnostics?.locale;
  const localePrefix = activeLocale ? `locale:${activeLocale}:` : '';
  const nextScope = `${localePrefix}${inputs ? `context:${canonicalizeJson(inputs)}` : 'session'}`;
  if (nextScope !== state.contextScope) {
    state.runner.forgetScope(state.contextScope);
    state.union.clear();
    state.slotSearch.clear();
    clearRecordJoinCache(state.runner);
    state.contextScope = nextScope;
  }
  if (freshness === 'refresh') {
    state.union.clear();
    state.slotSearch.clear();
    clearRecordJoinCache(state.runner);
  }
  return freshness === 'refresh' ? `fresh:${++state.batch}` : nextScope;
}

export function initializeProgramState(config: CoreSourceProgramConfig): ProgramState {
  const candidateSession = config.candidateSession;
  const native = candidateSession.native;
  const effectivePage = native.page;
  const effectiveConfig: CoreSourceProgramConfig = { ...config, gateway: candidateSession.gateway };
  const compiled = compileSources(effectivePage);
  for (const id of compiled.automatic) {
    const source = compiled.sources.get(id);
    if (source?.source.type === 'query') {
      const size = automaticQueryPageSize(
        source as QueryDataSource,
        reusableInitialSnapshot(source),
      );
      if (size) {
        compiled.limits.set(id, size);
      }
    }
  }
  const runner = createQueryRunner(effectiveConfig);
  const union = createUnionReader(runner);
  const slotSearch = createTableSlotSearchReader();
  const candidates = createCandidateValidator(
    effectivePage,
    effectiveConfig.gateway,
    effectiveConfig,
  );
  const defaultPeriodSources = new Set(
    [...compiled.sources]
      .filter(
        ([, source]): boolean =>
          source.source.type === 'query' &&
          hasPeriodQueryDefault(source.source.query, effectivePage),
      )
      .map(([id]): string => id),
  );
  const headerTables = flattenPageComponents(effectivePage).filter(
    (node): node is TableComponent => node.type === 'table',
  );
  const unsafeInitials = new Set(
    headerTables
      .filter(
        (table): boolean =>
          hasHeaderDefaults(table.props.columns) &&
          tableDefaultsRemote(effectivePage, table) &&
          effectivePage.dataSources[table.data.main]?.source.type === 'query',
      )
      .map((table): string => table.data.main),
  );
  const state: ProgramState = {
    page: effectivePage,
    config: effectiveConfig,
    candidateSession,
    native,
    compiled,
    runner,
    union,
    slotSearch,
    candidates,
    cascaded: cascadeSourceIds(effectivePage.dataSources),
    defaultPeriodSources,
    headerTables,
    unsafeInitials,
    defaults: buildDefaultFilterValues(effectivePage, effectiveConfig),
    batch: 0,
    contextScope: 'session',
    defaultConditions: (id, values, reuse = true): boolean => hasDefaultConditions(state, id, values, reuse),
    overridesSource: (id, values): boolean => isOverridesSource(state, id, values),
    sourceReadScope: (freshness, inputs): string => resolveSourceReadScope(state, freshness, inputs),
  };
  return state;
}

export interface PrepareViewRequest {
  id: string;
  conditions: FilterValues;
  view: TableQueryView;
  field?: string;
  previous?: TableQueryView;
}

export function prepareProgramView(
  state: ProgramState,
  request: PrepareViewRequest,
): TableQueryView {
  const { id, conditions, view, field, previous } = request;
  const source = state.page.dataSources[id];
  const table = state.headerTables.find((item): boolean => item.data.main === id);
  const normalized = table
    ? normalizeTableSelectView(state.page, id, table.props.columns, view)
    : view;
  if (source?.source.type !== 'pagedJoin' || !isPagedJoinQuery(source.source)) {
    return normalized;
  }
  return compilePagedJoin(
    state.page,
    id,
    conditions,
    reconcilePagedJoinView(source as PagedJoinDataSource, normalized, field, previous),
    {
      now: state.config.now ?? state.config.clock?.(),
      context: {
        displayInputs: state.config.displayInputs?.(),
        filterRevision: state.config.filterRevision?.(),
      },
    },
  ).view;
}
