import type { SortOrders, ValueSets } from '@metriccanvas/data-execution/runtime';
import type {
  DataSnapshot,
  Page,
  Row,
  TableColumn,
  TableComponent,
  TableQueryView,
} from '@metriccanvas/page/internal';
import type { FilterValue, FilterValues, PageSnapshotStream } from '../../../runtime/src';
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
  reconcileTablesAfterFilterChange,
  renderTableViewState,
  resetTableForFilterChange,
  resetTableOnFilterChange,
  selectTableSearchOption,
  setTablePage,
  setTablePageSize,
  setTableSearchDraft,
  syncTableColumns,
  type TableRenderPresentation,
} from './controller-interactions';

export { normalizeHeaderDraft };

interface TableController {
  view: (table: TableComponent) => TableQueryView;
  hierarchy: (table: TableComponent) => ReturnType<typeof readTableHierarchy>;
  hierarchySnapshot: (table: TableComponent, snapshot: DataSnapshot) => DataSnapshot;
  hierarchyRows: (table: TableComponent, rows: readonly Row[]) => Row[];
  captureTables: (sections: Page['sections']) => ReturnType<typeof captureTablesState>;
  columnEligible: (table: TableComponent, column: TableColumn) => boolean;
  project: (table: TableComponent) => TableComponent;
  syncColumns: (table: TableComponent) => void;
  syncCandidates: () => void;
  candidateBinding: (table: TableComponent) => ReturnType<typeof buildCandidateBinding>;
  binding: (
    table: TableComponent,
    presentation: TableRenderPresentation,
  ) => ReturnType<typeof buildTableRenderBinding>;
  present: (
    table: TableComponent,
    rows: readonly Row[],
    complete?: boolean,
    sortOrders?: SortOrders,
  ) => ReturnType<typeof presentTableRows>;
  render: (table: TableComponent) => ReturnType<typeof renderTableViewState>;
  headers: (table: TableComponent) => ReturnType<typeof readTableHeaders>;
  searchDraft: (table: TableComponent) => string;
  searchOption: (table: TableComponent) => string | undefined;
  selectSearchOption: (table: TableComponent, value: string) => void;
  setSearchDraft: (table: TableComponent, query: string) => void;
  search: (table: TableComponent, query: string) => void;
  page: (table: TableComponent, pageIndex: number) => void;
  pageSize: (table: TableComponent, pageSize: number) => void;
  sort: (table: TableComponent, sort: TableQueryView['sort']) => void;
  header: (table: TableComponent, field: string, value: TableHeaderFilterValue | null) => void;
  reset: (table: TableComponent, previous: FilterValues, next: FilterValues) => void;
  resetForFilterChange: (
    table: TableComponent,
    changedIds: ReadonlySet<string>,
    options?: { notify?: boolean },
  ) => boolean;
  reconcileFilterChange: (
    sections: Page['sections'],
    changedIds: ReadonlySet<string>,
    options: { resetTables: boolean; revisionChanged: boolean },
  ) => boolean;
  updatePage: (nextPage: Page) => void;
  dispose: () => void;
}

/** Draft ownership and event adaptation; committed values live exclusively in TableSession. */
export function createTableController(
  page: Page,
  stream: () => PageSnapshotStream | null,
  changed: () => void,
  {
    conditions = (): Map<string, FilterValue> => new Map(),
    candidateContext = (): Record<string, never> => ({}),
    hierarchyContext,
    valueSets,
  }: {
    conditions?: () => FilterValues;
    candidateContext?: TableCandidateContextGetter;
    hierarchyContext?: TableHierarchyContextGetter;
    valueSets?: () => ValueSets | undefined;
  } = {},
): TableController {
  const ctx = createTableControllerContext({
    page,
    stream,
    changed,
    conditions,
    candidateContext,
    hierarchyContext,
    valueSets,
  });

  return {
    view: (table): ReturnType<typeof currentTableView> => currentTableView(ctx, table),
    hierarchy: (table): ReturnType<typeof readTableHierarchy> => readTableHierarchy(ctx, table),
    hierarchySnapshot: (table, snapshot): DataSnapshot =>
      resolveHierarchySnapshot(ctx, table, snapshot),
    hierarchyRows: (table, rows): Row[] => resolveHierarchyRows(ctx, table, rows),
    captureTables: (sections): ReturnType<typeof captureTablesState> =>
      captureTablesState(ctx, sections),
    columnEligible: (table, column): boolean => isColumnEligible(ctx, table, column),
    project: (table): TableComponent => projectTableComponent(ctx, table),
    syncColumns: (table): void => syncTableColumns(ctx, table),
    syncCandidates: (): void => syncAllCandidates(ctx),
    candidateBinding: (table): ReturnType<typeof buildCandidateBinding> =>
      buildCandidateBinding(ctx, table),
    binding: (table, presentation): ReturnType<typeof buildTableRenderBinding> =>
      buildTableRenderBinding(ctx, table, presentation),
    present: (
      table,
      rows,
      complete = false,
      sortOrders?: SortOrders,
    ): { rows: Row[]; totalCount: number; pageIndex: number } =>
      presentTableRows(ctx, table, rows, complete, sortOrders),
    render: (table): ReturnType<typeof renderTableViewState> => renderTableViewState(ctx, table),
    headers: (table): ReturnType<typeof readTableHeaders> => readTableHeaders(ctx, table),
    searchDraft: (table): string => readSearchDraft(ctx, table),
    searchOption: (table): string | undefined => readSearchOption(ctx, table),
    selectSearchOption: (table, value): void => selectTableSearchOption(ctx, table, value),
    setSearchDraft: (table, query): void => setTableSearchDraft(ctx, table, query),
    search: (table, query): void => applyTableSearch(ctx, table, query),
    page: (table, pageIndex): void => setTablePage(ctx, table, pageIndex),
    pageSize: (table, pageSize): void => setTablePageSize(ctx, table, pageSize),
    sort: (table, sort): void => applyTableSort(ctx, table, sort),
    header: (table, field, value): void => applyTableHeaderFilter(ctx, table, field, value),
    reset: (table, previous, next): void => resetTableOnFilterChange(ctx, table, previous, next),
    resetForFilterChange: (table, changedIds, options): boolean =>
      resetTableForFilterChange(ctx, table, changedIds, options?.notify ?? true),
    reconcileFilterChange: (sections, changedIds, options): boolean =>
      reconcileTablesAfterFilterChange(ctx, sections, changedIds, options),
    updatePage: (nextPage): void => updateTableControllerPage(ctx, nextPage),
    dispose: (): void => disposeTableController(ctx),
  };
}
