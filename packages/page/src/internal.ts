/**
 * `@metriccanvas/page/internal` — 仓内自用的完整内部契约面，按 5 个子域与共享领域原语分区组织。
 * 对外集成应用只消费 `@metriccanvas/page`（见 `./index.ts`），`@metriccanvas/engine` 与
 * `@metriccanvas/embed` 的公开入口禁止导入或重导出本入口。
 */

// ---------------------------------------------------------------------------
// Shared domain primitives (page, document, field, filter, condition, table, snapshot, version)
// ---------------------------------------------------------------------------
export * from './components/ai-summary';
export * from './filters/amount-filter';
export * from './components/bar-forecast-boundary';
export * from './canonical-json';
export { ownEntry, setOwnEntry } from './own-entry';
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
export * from './compute';
export * from './condition';

// ---------------------------------------------------------------------------
// Subdomain: query (`./query/`)
// ---------------------------------------------------------------------------
export * from './query/data-source';
export * from './query/data-source-references';
export * from './query/display-query-rows';
export * from './query/dqe-object';
// ---------------------------------------------------------------------------
// Subdomain: validate (`./validate/`)
// ---------------------------------------------------------------------------
export * from './errors';
export { independentExclusionFilterIds } from './filters/exclusion-filters';
export * from './fields/field';
export * from './fields/field-resolution';
export * from './fields/field-selection';
export { fileNameErrors } from './validate/file-name';
export {
  BUILTIN_IOC_NAMED_SET_IDS,
  type BuiltinIocNamedSetId,
  isBuiltinIocNamedSetId,
  suggestBuiltinNamedSetId,
} from './validate/row-filter-validation';
export * from './filters/filter';
export {
  candidateDependencies,
  dimensionSelectionIssue,
  filterDependencies,
  filterExecutionDependencies,
  matchingDimensionDefault,
} from './filters/filter-dependencies';
export { filterGroupOptions } from './filters/filter-group';
export {
  filterOverrideTargets,
  IOC_KEY_OFFICE_FILTER_IDS,
  overriddenFilterIds,
} from './filters/filter-overrides';
export * from './filters/filter-text-value';
export * from './period/finalization-default';
// ---------------------------------------------------------------------------
// Subdomain: normalize (`./normalize/`)
// ---------------------------------------------------------------------------
export * from './ioc/header-binding';
export * from './i18n';
export { assertNoQueryParamReferences } from './params/inline-query-params';
export {
  iocHeaderFilterIds,
  iocOfficeNavigation,
  standardIocRegionFilter,
} from './ioc/ioc-header-controls';
export * from './ioc/ioc-region-policy';
export {
  lintPageTables,
  type TableLintFinding,
  type TableLintReport,
  type TableLintSeverity,
} from './lint/table-linter';
export { metricCardTipAnchor } from './components/metric-card';
export {
  NATIVE_IOC_SCHEMA_MINOR,
  nativeIocBindingTargets,
  nativeIocFilters,
  nativeIocRuntimePage,
  nativeSourceFilterIds,
  supportsNativePreparation,
} from './ioc/native-ioc';
export {
  declaredNavigationTargets,
  filterURLKeys,
  isNavigationHref,
  navigationErrors,
  readLevelURLSelection,
  tableColumnNavigation,
  urlInputErrors,
} from './components/navigate';
export * from './normalize/compatibility';
export { basicNumberFormat } from './fields/number-format';
export * from './page';
export * from './page-document';
export * from './page-list-entry';
export * from './params/page-param';
export * from './query/paged-join';
export { pagedJoinHasComparison, pagedJoinProjectionFields } from './query/paged-join-compute';
export * from './query/paged-join-view';
export type { PagedUnionDataSource, PagedUnionMember, PagedUnionSource } from './query/paged-union';
export { unionMemberKeyFields, validUnionKeyPart } from './query/paged-union-identity';
// ---------------------------------------------------------------------------
// Subdomain: edit (`./edit/`)
// ---------------------------------------------------------------------------
export { type ParameterProgramRequest, runPageParameterProgram } from './params/parameter-program';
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
export * from './edit/presentation-edit';
export * from './edit/presentation-operation';
export * from './edit/presentation-policy';
export * from './query';
export * from './query/query-dependencies';
export * from './query/query-error';
export { hasQueryParamReferences } from './params/query-param-references';
export * from './query/query-result-where';
export * from './query/query-rows';
export * from './query/query-selection';
export { normalizeQueryTime, QueryTimeRangeError } from './query/query-time';
export { reportExportScale } from './components/report-export';
export * from './params/resolve-page-params';
export * from './query/result-field-contract';
// ---------------------------------------------------------------------------
// Subdomain: schema (`./schema/`)
// ---------------------------------------------------------------------------
export { pageAuthoringSchema, pageSchema } from './schema';
export { type AuthoringProfile, deriveProfileAuthoringSchema } from './schema-profile';
export { compositeCardChildTypes } from './schema/component';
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
export { semanticValueFormat } from './fields/semantic-format';
export * from './query/snapshot';
export * from './query/source-candidates';
export * from './components/tab-state';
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
export * from './params/text-value';
export { currentTimeValue, timeFilterBoundaryError } from './period/time-filter-boundary';
export * from './period/time-mode';
export * from './period/time-param';
export {
  normalizePageDocument,
  type PageParseOptions,
  type PageParseResult,
  parsePage,
  parseRuntimePage,
  validate,
} from './validate';
export * from './version';
