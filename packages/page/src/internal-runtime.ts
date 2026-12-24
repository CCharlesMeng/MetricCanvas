/**
 * 渲染期与取数期内部契约面：仅供统一运行时与数据执行层消费，不含创作期编辑与 Schema 派生工具。
 */

export * from './canonical-json';
export * from './components/ai-summary';
export * from './components/bar-forecast-boundary';
export * from './components/cell-fallback';
export * from './components/chart-option';
export * from './components/component-catalog';
export * from './components/component-value';
export {
  flattenPageComponents,
  walkComponents,
  walkDocumentComponents,
  walkPageComponents,
} from './components/component-walk';
export { metricCardTipAnchor } from './components/metric-card';
export {
  declaredNavigationTargets,
  filterURLKeys,
  isNavigationHref,
  navigationErrors,
  readLevelURLSelection,
  tableColumnNavigation,
  urlInputErrors,
} from './components/navigate';
export { reportExportScale } from './components/report-export';
export * from './components/tab-state';
export * from './compute';
export * from './condition';
export * from './errors';
export * from './fields/field';
export * from './fields/field-resolution';
export * from './fields/field-selection';
export { basicNumberFormat } from './fields/number-format';
export { semanticValueFormat } from './fields/semantic-format';
export * from './filters/amount-filter';
export * from './filters/currency-tokens';
export { independentExclusionFilterIds } from './filters/exclusion-filters';
export * from './filters/filter';
export {
  candidateDependencies,
  dimensionSelectionIssue,
  filterDependencies,
  filterExecutionDependencies,
  matchingDimensionDefault,
} from './filters/filter-dependencies';
export { filterGroupOptions, optionalFilterGroupIds } from './filters/filter-group';
export {
  filterOverrideTargets,
  IOC_KEY_OFFICE_FILTER_IDS,
  overriddenFilterIds,
} from './filters/filter-overrides';
export * from './filters/filter-text-value';
export * from './i18n';
export * from './ioc/header-binding';
export {
  IOC_CURRENCY_FILTER_ID,
  iocHeaderFilterIds,
  iocOfficeNavigation,
  standardIocCurrencyFilter,
  standardIocRegionFilter,
} from './ioc/ioc-header-controls';
export * from './ioc/ioc-region-policy';
export {
  NATIVE_IOC_SCHEMA_MINOR,
  nativeIocBindingTargets,
  nativeIocFilters,
  nativeIocRuntimePage,
  nativeSourceFilterIds,
  supportsNativePreparation,
} from './ioc/native-ioc';
export * from './normalize/compatibility';
export { ownEntry, setOwnEntry } from './own-entry';
export * from './page';
export * from './page-document';
export * from './page-list-entry';
export { initializePageParams, seedPageParamFilters } from './params/initialize-page-params';
export * from './params/page-param';
export * from './params/resolve-page-params';
export * from './params/text-value';
export * from './period/finalization-default';
export type { PeriodAggregation, PeriodAggregationCase } from './period/period-aggregation';
export * from './period/period-comparison';
export * from './period/period-facts';
export * from './period/period-filter';
export * from './period/period-query';
export {
  hasPeriodQueryDefault,
  hasPeriodQueryDefault as hasIocPeriodDefault,
  withPeriodQueryDefaults,
  withPeriodQueryDefaults as withIocPeriodDefaults,
} from './period/period-query-defaults';
export { currentTimeValue, timeFilterBoundaryError } from './period/time-filter-boundary';
export * from './period/time-mode';
export * from './period/time-param';
export * from './query';
export * from './query/data-source';
export * from './query/data-source-references';
export * from './query/display-query-rows';
export * from './query/dqe-object';
export * from './query/paged-join';
export { pagedJoinHasComparison, pagedJoinProjectionFields } from './query/paged-join-compute';
export * from './query/paged-join-view';
export type { PagedUnionDataSource, PagedUnionMember, PagedUnionSource } from './query/paged-union';
export { unionMemberKeyFields, validUnionKeyPart } from './query/paged-union-identity';
export * from './query/query-dependencies';
export * from './query/query-error';
export * from './query/query-result-where';
export * from './query/query-rows';
export * from './query/query-selection';
export { normalizeQueryTime, QueryTimeRangeError } from './query/query-time';
export * from './query/result-field-contract';
export * from './query/snapshot';
export * from './query/source-candidates';
export type { Condition, ConditionScalar } from './schema/condition';
export type { LocaleCode, PageI18n, PageLocaleBundle } from './schema/i18n';
export type { IocHeaderDeclaration } from './schema/ioc-header';
export {
  type MapGeography,
  type MapGeographyEntry,
  mapGeographyEntryZ,
} from './schema/map-geography';
export type { NavigationBinding, NavigationTarget } from './schema/navigation';
export type { CategoryLabels, ColorRule } from './schema/presentation';
export { legacyTableCandidateSearch } from './table/candidate-search';
export * from './table/columns';
export * from './table/expansion';
export {
  hasHeaderDefaults,
  headerDefaultValues,
  tableDefaultsRemote,
} from './table/header-defaults';
export { tableHeaderInputErrors, tableHeaderParamReferences } from './table/header-params';
export * from './table/query-view';
export * from './table/search';
export { normalizeTableSelectValues, normalizeTableSelectView } from './table/select-values';
export * from './table/slot-search';
export * from './table/table-pinned';
export {
  normalizePageDocument,
  type PageParseOptions,
  type PageParseResult,
  parsePage,
  parseRuntimePage,
  validate,
} from './validate';
export * from './version';
