export { createPageDataExecutor } from './execute';
export type { PageDataExecutor } from './execute';
export type {
  DataGateway,
  FilterCandidate,
  FilterCandidatesRequest,
  FilterCandidatesResult,
  FilterCandidatesGateway,
  DataGatewayResult,
  QueryDiagnosticContext,
  DimensionValueCandidate,
  DimensionValuesResult,
  DimensionValuesRequest,
  DimensionValuesGateway,
  RuntimeDataGateway,
} from './ports';

export type {
  ColumnCandidate,
  ColumnCandidateProgress,
  ColumnCandidatesPage,
  ColumnCandidatesQuery,
} from './ports';

export { withOperationMapRegion, type OperationMapRegionAdapter } from './ioc/operation-map-region';

export type { FinalizationSourceDefinition } from './finalization/finalization';
export type { MetricDefinition, MetricDefinitionsGateway } from './ports';
export type { SortOrder, SortOrders } from './table/sort-orders';
export type { ValueSet, ValueSets } from './value-sets';
