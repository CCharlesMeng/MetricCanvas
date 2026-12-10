import type { SortOrders, ValueSets } from '@metriccanvas/data-execution/runtime';
import type {
  DataSnapshot,
  Page,
  Row,
  TableColumn,
  TableComponent,
  TableQueryView,
} from '@metriccanvas/page/internal';
import type { FilterValues, PageSnapshotStream } from '../../../runtime/src';
import type { TableHeaderFilterValue } from '../../../widgets/src/internal';
import {
  buildCandidateBinding,
  readTableHierarchy,
  resolveHierarchyRows,
  resolveHierarchySnapshot,
  syncAllCandidates,
} from './controller-candidates';
import {
  createTableControllerContext,
  currentTableView,
  normalizeHeaderDraft,
  type TableCandidateContextGetter,
  type TableHierarchyContextGetter,
  updateTableControllerPage,
} from './controller-context';
import {
  applyTableHeaderFilter,
  applyTableSearch,
  applyTableSort,
  buildTableRenderBinding,
  captureTablesState,
  disposeTableController,
  isColumnEligible,
  presentTableRows,
  projectTableComponent,
  readSearchDraft,
  readSearchOption,
  readTableHeaders,
  renderTableViewState,
  resetTableOnFilterChange,
  selectTableSearchOption,
  setTablePage,
  setTablePageSize,
  setTableSearchDraft,
  syncTableColumns,
  type TableRenderPresentation,
} from './controller-interactions';

export { normalizeHeaderDraft };

/** Draft ownership and event adaptation; committed values live exclusively in TableSession. */
export function createTableController(
  page: Page,
  stream: () => PageSnapshotStream | null,
  changed: () => void,
  conditions: () => FilterValues = () => new Map(),
  candidateContext: TableCandidateContextGetter = () => ({}),
  hierarchyContext?: TableHierarchyContextGetter,
  valueSets?: () => ValueSets | undefined,
) {
  const ctx = createTableControllerContext(
    page,
    stream,
    changed,
    conditions,
    candidateContext,
    hierarchyContext,
    valueSets,
  );

  return {
    view: (table: TableComponent) => currentTableView(ctx, table),
    hierarchy: (table: TableComponent) => readTableHierarchy(ctx, table),
    hierarchySnapshot: (table: TableComponent, snapshot: DataSnapshot) =>
      resolveHierarchySnapshot(ctx, table, snapshot),
    hierarchyRows: (table: TableComponent, rows: readonly Row[]) =>
      resolveHierarchyRows(ctx, table, rows),
    captureTables: (sections: Page['sections']) => captureTablesState(ctx, sections),
    columnEligible: (table: TableComponent, column: TableColumn) =>
      isColumnEligible(ctx, table, column),
    project: (table: TableComponent) => projectTableComponent(ctx, table),
    syncColumns: (table: TableComponent) => syncTableColumns(ctx, table),
    syncCandidates: () => syncAllCandidates(ctx),
    candidateBinding: (table: TableComponent) => buildCandidateBinding(ctx, table),
    binding: (table: TableComponent, presentation: TableRenderPresentation) =>
      buildTableRenderBinding(ctx, table, presentation),
    present: (table: TableComponent, rows: readonly Row[], complete = false, sortOrders?: SortOrders) =>
      presentTableRows(ctx, table, rows, complete, sortOrders),
    render: (table: TableComponent) => renderTableViewState(ctx, table),
    headers: (table: TableComponent) => readTableHeaders(ctx, table),
    searchDraft: (table: TableComponent) => readSearchDraft(ctx, table),
    searchOption: (table: TableComponent) => readSearchOption(ctx, table),
    selectSearchOption: (table: TableComponent, value: string) =>
      selectTableSearchOption(ctx, table, value),
    setSearchDraft: (table: TableComponent, query: string) => setTableSearchDraft(ctx, table, query),
    search: (table: TableComponent, query: string) => applyTableSearch(ctx, table, query),
    page: (table: TableComponent, pageIndex: number) => setTablePage(ctx, table, pageIndex),
    pageSize: (table: TableComponent, pageSize: number) => setTablePageSize(ctx, table, pageSize),
    sort: (table: TableComponent, sort: TableQueryView['sort']) => applyTableSort(ctx, table, sort),
    header: (table: TableComponent, field: string, value: TableHeaderFilterValue | null) =>
      applyTableHeaderFilter(ctx, table, field, value),
    reset: (table: TableComponent, previous: FilterValues, next: FilterValues) =>
      resetTableOnFilterChange(ctx, table, previous, next),
    updatePage: (nextPage: Page) => updateTableControllerPage(ctx, nextPage),
    dispose: () => disposeTableController(ctx),
  };
}
