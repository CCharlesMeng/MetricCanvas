/**
 * Package-internal runtime entry for `runtime-ui` within `@metriccanvas/engine`.
 * Symbols here are NOT part of the public `@metriccanvas/engine` API contract.
 */
export { readInspectedColumn } from './inspection/auxiliary';
export { updateInspector } from './inspection/session';
export { detailViewInput } from './detail-view';
export { candidateScopeKey } from './dimension-values';
export { withExportPermission } from './display-inputs';
export { prepareExportSnapshots } from './export-snapshots';
export { requestsRollingFinalization, resolveFilterValueDiff } from './filter-state';
export { diffFilterValueIds, sameFilterValues } from './filter-state/normalize';
export { filterInputIssue } from './navigation-inputs';
export {
  compilePresentation,
  type PendingSectionSlot,
  type Presentation,
  projectPresentationRows,
  resolvePresentationRow,
} from './presentation';
export {
  type ColumnCandidatesSnapshot,
  createColumnCandidatesSession,
} from './table/column-candidates/column-candidate-session';
export {
  type IdleSchedule,
  scheduleCandidateIdle,
} from './table/column-candidates/preload';
export {
  createRowExpansionController,
  type RowTableInstance,
  singleExpandableParent,
} from './table/expansion';
export {
  isTableSourceFilterAffected,
  type PageTableFilterResetOptions,
  type PageTableFilterResetPlan,
  pinnedFilterKey,
  pinnedFollowSourceIds,
  resolvePageTableFilterReset,
  resolveTableFilterReset,
  type TableFilterResetAction,
  type TableFilterResetDecision,
} from './table/filter-reset-policy';
export {
  createHierarchySelectionSession,
  type HierarchyContext,
  type HierarchySelection,
  hierarchyRows,
  resolveHierarchySelection,
  rowExpansionFilters,
} from './table/hierarchy-selection';
export { createTableSession, type TableSession } from './table/table-session';
export { inspectionMessages } from './inspection/messages';
