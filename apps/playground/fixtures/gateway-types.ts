import type { DataGateway, FilterCandidatesGateway, RuntimeDataGateway } from '@metriccanvas/engine';

/** Composite previews route candidate requests only to fixtures that implement the port. */
export type PreviewFilterGateway = RuntimeDataGateway & FilterCandidatesGateway;
export type ColumnCandidatesResponse = ReturnType<NonNullable<DataGateway['fetchColumnCandidates']>>;
