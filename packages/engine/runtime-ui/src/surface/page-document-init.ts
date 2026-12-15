import { debugWarn, supportsMembershipCandidates } from '@metriccanvas/data-execution/runtime';
import { canonicalizeJson, type Page, type TypedError } from '@metriccanvas/page';
import {
  applyResolvedTextPaths,
  collectFilterTextValueReferences,
  dataSourceMode,
  engineUiMessages,
  type FilterDeclaration,
  type FilterTextValueUsage,
  formatPeriod,
  initialTabSelections,
  isChartOptionError,
  localizeFilterTextUsages,
  localizePageDocument,
  nativeIocRuntimePage,
  type PageParamValue,
  parseRuntimePage,
  resolveParamTextValuesWithPaths,
  type ValueFormatPreset,
} from '@metriccanvas/page/internal';
import {
  type DisplaySnapshot,
  type ExecutionBootstrap,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
  type PageParamValues,
  type RuntimeDataGateway,
  resolvePageParams,
} from '../../../runtime/src';
import { formatValue } from '../../../widgets/src/internal';
import {
  type PendingPeriodChoice,
  resolvePendingPeriodChoice,
} from '../filters/pending-period-mode';
import { initialTabsFromSearch } from '../initial-tabs';
import { initializeRenderablePage } from '../page-inputs';
import { classifyRuntimeError, warnRuntimeFallback } from '../runtime-errors';
import { initialSectionGroup } from '../section-navigation';
import type { RuntimeConfigurationError, RuntimeViewEvent } from '../types';
import { runtimeVersionError } from '../version-error';
import {
  configurationIssue,
  type RuntimeFilterState,
  type SurfaceLifecycleSnapshot,
} from './types';

export type ParseDocumentOutcome =
  | {
      ok: false;
      phase: 'version-error';
      error: Extract<RuntimeViewEvent, { type: 'version-error' }>;
    }
  | { ok: false; phase: 'configuration-error'; error: RuntimeConfigurationError }
  | { ok: false; phase: 'invalid'; visibleErrors: TypedError[]; rawErrors: TypedError[] }
  | {
      ok: true;
      loaded: Page;
      paramDeclarations: NonNullable<Page['params']>;
      params: { values: PageParamValues; missing: string[] };
      initialTabs: ReadonlyMap<string, string>;
      tabSelections: Record<string, string>;
      selectedGroup: string | undefined;
    };

export function visibleValidationErrors(errors: TypedError[]): TypedError[] {
  for (const error of errors) {
    if (isChartOptionError(error)) {
      console.error('[MetricCanvas][CHART_OPTION_INVALID]', error);
    }
  }
  return errors.filter((error): boolean => !isChartOptionError(error));
}

export function singleOptionSelected(
  value: FilterValue | undefined,
  options: readonly string[],
): boolean {
  return (
    value?.type === 'dimension' && value.values.length === 1 && options.includes(value.values[0])
  );
}

export function localFilterInitializationIssue(
  optionsById: ReadonlyMap<string, readonly string[]>,
  values: Map<string, FilterValue>,
  bootstrap: ExecutionBootstrap | undefined,
  strict: boolean,
): TypedError | undefined {
  for (const [id, options] of optionsById) {
    const value = values.get(id);
    if (value && !singleOptionSelected(value, options)) {
      if (strict) {
        return {
          type: 'DATA_CONTEXT_ERROR',
          path: `/filters/${id}`,
          message: '目标筛选取值不在可用候选中',
        };
      }
      values.delete(id);
    }
    if (bootstrap && !singleOptionSelected(bootstrap.filters.get(id), options)) {
      return {
        type: 'DATA_CONTEXT_ERROR',
        path: '/filters',
        message: '执行快照中的筛选按钮组值不在候选项中',
      };
    }
  }
}

function parseFailureOutcome(
  errors: TypedError[],
  versionIssue: Extract<RuntimeViewEvent, { type: 'version-error' }> | undefined,
): Extract<ParseDocumentOutcome, { ok: false }> {
  if (versionIssue) {
    debugWarn(
      '[MetricCanvas][PAGE_SCHEMA_VERSION_UNSUPPORTED] Declared schemaVersion is outside supportedVersions and failed precheck',
      errors,
    );
    return { ok: false, phase: 'version-error', error: versionIssue };
  }
  return {
    ok: false,
    phase: 'invalid',
    visibleErrors: visibleValidationErrors(errors),
    rawErrors: errors,
  };
}

export function formatParamTextValue(
  value: PageParamValue,
  format: ValueFormatPreset | undefined,
  locale?: string,
): string {
  if (Array.isArray(value)) {
    return value.join(engineUiMessages(locale).listSeparator);
  }
  if (typeof value === 'object') {
    return formatPeriod(value, locale);
  }
  return formatValue(value, format, undefined, { locale });
}

export function localizeRuntimeDeclaration(
  base: Page,
  raw: unknown,
  params: { values: PageParamValues; missing: readonly string[] } | undefined,
  fallbackTextBindings: readonly FilterTextValueUsage[],
  locale: string,
): { localized: Page; usages: FilterTextValueUsage[] } {
  let localized = localizePageDocument(base, locale);
  if (!raw || !params) {
    return { localized, usages: localizeFilterTextUsages(fallbackTextBindings, localized, locale) };
  }
  const localizedRaw = localizePageDocument(raw, locale);
  const projection = resolveParamTextValuesWithPaths(localizedRaw, {
    values: params.values,
    missingParams: new Set(params.missing),
    locale,
    format: (value, format): string => formatParamTextValue(value, format, locale),
  });
  if (projection.resolvedTexts.length > 0) {
    localized = applyResolvedTextPaths(localized, projection.resolvedTexts);
  }
  return {
    localized,
    usages: collectFilterTextValueReferences(projection.document),
  };
}

export function parseAndValidateDocument(
  raw: unknown,
  search: string,
  gatewayOverride: RuntimeDataGateway | undefined,
  bootstrap: ExecutionBootstrap | undefined,
): ParseDocumentOutcome {
  if (bootstrap && canonicalizeJson(raw) !== canonicalizeJson(bootstrap.document)) {
    const errors: TypedError[] = [
      { type: 'DATA_CONTEXT_ERROR', path: '/', message: '执行快照与页面文档不匹配' },
    ];
    return { ok: false, phase: 'invalid', visibleErrors: errors, rawErrors: errors };
  }
  const versionIssue = runtimeVersionError(raw);
  const declared = parseRuntimePage(raw, undefined, (diagnostics): void =>
    debugWarn(
      versionIssue
        ? '[MetricCanvas][PAGE_SCHEMA_VERSION_COMPAT] Declared schemaVersion is outside supportedVersions; precheck passed, continuing render'
        : '[MetricCanvas][PAGE_SCHEMA_CAPABILITY_FLOOR] 页面声明版本低于使用能力的引入版本',
      diagnostics,
    ),
  );
  if (!declared.ok) {
    return parseFailureOutcome(declared.errors, versionIssue);
  }
  const paramDeclarations = declared.page.params ?? [];
  const initialTabs = initialTabsFromSearch(declared.page, search);
  const params = bootstrap
    ? { values: bootstrap.params, missing: [] as string[] }
    : resolvePageParams(search, paramDeclarations, {
        strict: declared.page.strictURLInputs === true,
      });
  const sourceLocale = declared.page.i18n?.defaultLocale;
  const parsed =
    paramDeclarations.length === 0
      ? declared
      : parseRuntimePage(raw, {
          textValues: {
            values: params.values,
            missingParams: new Set(params.missing),
            locale: sourceLocale,
            format: (value, format): string => formatParamTextValue(value, format, sourceLocale),
          },
        });
  if (!parsed.ok) {
    return parseFailureOutcome(parsed.errors, versionIssue);
  }
  let loaded: Page;
  let selectedGroup: string | undefined;
  try {
    loaded = nativeIocRuntimePage(
      initializeRenderablePage(parsed.page, params.values, params.missing),
      supportsMembershipCandidates(gatewayOverride),
    );
    selectedGroup = initialSectionGroup(loaded, params.values);
  } catch (cause) {
    const errors = [
      classifyRuntimeError(
        cause,
        '/params',
        '页面参数无法生成合法查询条件或内容组，请检查输入值与窗口范围',
      ),
    ];
    return { ok: false, phase: 'invalid', visibleErrors: errors, rawErrors: errors };
  }
  const configIssue = configurationIssue(dataSourceMode(loaded.dataSources), gatewayOverride);
  if (configIssue) {
    return { ok: false, phase: 'configuration-error', error: configIssue };
  }
  return {
    ok: true,
    loaded,
    paramDeclarations,
    params,
    initialTabs,
    tabSelections: initialTabSelections(loaded, search),
    selectedGroup,
  };
}

export function computePeriodFactKey(snapshot: DisplaySnapshot | undefined): string {
  return canonicalizeJson([snapshot?.periods ?? {}, snapshot?.timeZone ?? null]);
}

export function collectPendingInitialFilters(
  declarations: readonly FilterDeclaration[],
  filterValues: FilterValues,
  fromURL: ReadonlyMap<string, FilterValue>,
): Set<string> {
  return new Set(
    declarations
      .filter(
        (filter): boolean | undefined =>
          (filter.type === 'timePoint' || filter.type === 'timeRange') &&
          filter.availability?.initial &&
          !filterValues.has(filter.id) &&
          !fromURL.has(filter.id),
      )
      .map((filter): string => filter.id),
  );
}

export function seedPendingInitialFilters(
  pendingInitial: Set<string>,
  filterValues: FilterValues,
  defaults: ReadonlyMap<string, FilterValue>,
): Map<string, FilterValue> {
  const seeded = new Map(filterValues);
  for (const id of pendingInitial) {
    if (filterValues.has(id)) {
      pendingInitial.delete(id);
      continue;
    }
    const value = defaults.get(id);
    if (value) {
      seeded.set(id, value);
      pendingInitial.delete(id);
    }
  }
  return seeded;
}

export function computePeriodFactDefaults(
  declarations: readonly FilterDeclaration[],
  displaySnapshot: DisplaySnapshot | undefined,
  revision: number,
  finalizationDates: ReadonlyMap<string, string> | undefined,
): Map<string, FilterValue> {
  try {
    return initialFilterValues(
      [...declarations],
      new Date(),
      displaySnapshot,
      revision,
      finalizationDates,
    );
  } catch (cause) {
    warnRuntimeFallback('PERIOD_FACTS', '刷新统计期间默认值失败，回退空默认值', cause);
    return new Map();
  }
}

export function applyPendingPeriodsToFilterState(
  state: RuntimeFilterState,
  page: Page,
  dates: ReadonlyMap<string, string>,
  chosenPendingPeriods: ReadonlyMap<string, PendingPeriodChoice>,
  initialPeriodModes: ReadonlyMap<string, unknown>,
): void {
  const pending = state.preparation();
  const now = state.clock();
  const chosen = (page.filters ?? []).flatMap((filter): never[] | readonly [readonly [string, FilterValue]] => {
    const choice = chosenPendingPeriods.get(filter.id);
    return filter.type === 'timeRange' && choice && pending.has(filter.id)
      ? ([[filter.id, resolvePendingPeriodChoice(filter, choice, dates, now)] as const] as const)
      : [];
  });
  if (!chosen.length) {
    return;
  }
  const result = state.commit({ type: 'applyDraft', changes: chosen });
  if (!result.ok) {
    for (const [id] of chosen) {
      if (!initialPeriodModes.has(id)) {
        state.preparing(id, false);
      }
    }
  }
}

export function initialLifecycleSnapshot(): SurfaceLifecycleSnapshot {
  return {
    pageState: { phase: 'loading' },
    initializing: true,
    snapshots: new Map(),
    blockedFilters: [],
    confirmationFilters: [],
    preparingFilters: [],
    initialPeriodModes: new Map(),
    chosenPendingPeriods: new Map(),
    filterValues: new Map(),
    pageParams: new Map(),
    sourceSnapshot: undefined,
    filterRevision: 0,
    initialTabs: new Map(),
    tabSelections: {},
    dimensionCandidates: new Map(),
    tableViews: {},
    tablePageSizes: {},
    appliedTableHeaderFilters: {},
    tableRevision: 0,
    selectedGroup: undefined,
    declarations: [],
    candidateClock: new Date(),
    resolvedFinalizationDates: undefined,
    fetchMetricDefinitions: undefined,
  };
}
