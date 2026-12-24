export { inspectShape } from './query/response-shape';
export { type QueryObservation, markWorkbenchCacheHit } from './query/inspection';
export { withAbortSignals } from './abort-signals';
/** Lockstep engine integration; one-shot callers use the root entry. */
export {
  debugWarn,
  resetDebugWarningSink,
  runtimeWarningsEnabled,
  setDebugWarningSink,
} from './debug-warnings';
export {
  inheritFinalizationCache,
  invalidateFinalizationCache,
} from './finalization/finalization-cache';
export { composeEffectiveQuery, executeQuery } from './query/effective-query';
export type { QueryHeaderFilters } from './query/effective-query';
export { resolveQueryResultInputs } from './query/query-result-inputs';
export { preservedQueryError } from './query/query-error';
export { initialFilterValues } from './query/filter-values';
export type {
  FilterValue,
  FilterValues,
  DimensionFilterValue,
  TimeRangeFilterValue,
  TimePointFilterValue,
  BooleanFilterValue,
  NumberRangeFilterValue,
  SearchFilterValue,
} from './query/filter-values';
export { initializePageParams } from './page-params';
export { rawSnapshot } from './snapshots';

export * from './table/sort-orders';
export * from './value-sets';
export * from './table/table-view';
export * from './presentation/table-presentation';
export * from './presentation/chart-series-presentation';
export * from './presentation/chart-presentation';
export { metricCardPresentation } from './presentation/metric-card-presentation';
export { presentationQuerySources } from './query/query-projection';
export * from './table/table-defaults';
export * from './compute';
export * from './compute/join-aggregate';
export * from './compute/time-fill';
export * from './compute/snapshots';
export {
  createSourceProgram,
  defaultSourceView,
  type SourceProgram,
  type SourceRead,
  type SourceUpdate,
} from './source-program/session';
export {
  activeSourceIds,
  visibleSourceIds,
  executionSourceIds,
  compileSources,
} from './source-program/compiler';
export {
  reusableInitialSnapshot,
  SourceRangeError,
  DEFAULT_EXPORT_BATCH_SIZE,
  EXPORT_MAX_ROWS,
  EXPORT_PREPARATION_TIMEOUT_MS,
} from './source-program/range-policy';
export {
  automaticQueryPageSize,
  automaticQueryTableSources,
} from './source-program/table-pagination';

export { intersectQueryFilters } from './query/intersect-filters';
export {
  candidateContextKey,
  filterCandidatesRequest,
  validFilterCandidates,
} from './candidates/filter-candidates';
export { createCandidateGatewaySession } from './candidates/candidate-session';
export { createCandidateCache } from './candidates/candidate-cache';
export {
  candidateView,
  candidateKey,
  localColumnCandidates,
  sortColumnCandidates,
} from './candidates/column-candidates';
export type { ColumnCandidatesRead } from './source-program/column-candidates';

export { createCandidateValidator } from './candidates/candidate-validation';

export {
  createSourceCandidateSession,
  type SourceCandidateSession,
  sourceCandidatesGateway,
  projectSourceCandidates,
} from './candidates/source-candidates';
export {
  sourceCandidateWindow,
  withSourceCandidateSelection,
} from './candidates/source-candidate-window';
export {
  supportsMembershipCandidates,
  inheritMembershipCandidates,
} from './candidates/membership-candidates';

export {
  resolveFinalizationDates,
  type FinalizationSourceDefinition,
} from './finalization/finalization';
export { createFinalizationPreparation } from './finalization/finalization-preparation';

export type { ScreenProgress } from './screen-progress';
export { observeQueryHttpError } from './query/query-http-error';
export { createTableUnionProgress } from './table/table-union-progress';
