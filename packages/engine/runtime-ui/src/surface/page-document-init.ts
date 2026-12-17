import { debugWarn, supportsMembershipCandidates } from '@metriccanvas/data-execution/runtime';
import { canonicalizeJson, type Page, type TypedError } from '@metriccanvas/page';
import {
  applyResolvedTextPaths,
  collectFilterTextValueReferences,
  dataSourceMode,
  engineUiMessages,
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
  type ExecutionBootstrap,
  type PageParamValues,
  type RuntimeDataGateway,
  resolvePageParams,
} from '../../../runtime/src';
import { formatValue } from '../../../widgets/src/internal';
import { initialTabsFromSearch } from './initial-state/initial-tabs';
import { initializeRenderablePage } from './page-inputs';
import { classifyRuntimeError } from '../runtime-errors';
import { initialSectionGroup } from '../section-navigation';
import type { RuntimeConfigurationError, RuntimeViewEvent } from '../types';
import { runtimeVersionError } from '../version-error';
import { configurationIssue, type SurfaceLifecycleSnapshot } from './types';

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
  if (bootstrap != null && canonicalizeJson(raw) !== canonicalizeJson(bootstrap.document)) {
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

export function newSessionResetPatch(): Partial<SurfaceLifecycleSnapshot> {
  return {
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
  };
}

export function clearedAuthPatch(): Partial<SurfaceLifecycleSnapshot> {
  return {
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
  };
}
