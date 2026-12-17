import {
  evaluateTableView,
  type SortOrders,
  tableColumnPresentation,
} from '@metriccanvas/data-execution/runtime';
import {
  setOwnEntry,
  columnBindingKey,
  conditionSourceIds,
  fieldSelectionIds,
  flattenPageComponents,
  hasColumnConditions,
  hasOrderedDefaultSort,
  type Page,
  type Row,
  sourceFilterIds,
  type TableColumn,
  type TableComponent,
  type TableQueryView,
  tableColumnLeaves,
  tableHeaders,
  tablePinnedFollowsFilters,
  tableSearchOption,
  tableSearchValue,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../../../runtime/src';
import {
  shouldApplyTableHeaderFilter,
  type TableHeaderFilterValue,
  type TableViewState,
} from '../../../widgets/src/internal';
import type { TableRenderBinding } from '../component-dispatch/component-render';
import { changedFilters } from '../filters/filter-changes';
import {
  resetHierarchyDefault,
  syncAllCandidates,
  syncTableHierarchy,
} from './controller-candidates';
import {
  computedFailureBinding,
  currentTableView,
  isAllSelection,
  isRemoteTable,
  localTableSession,
  normalizeHeaderDraft,
  operateRemoteTable,
  pausedTableFields,
  renderTableHeaders,
  tableColumns,
  tableConditionContext,
  type TableControllerContext,
  tableFailureNotice,
} from './controller-context';
import { declaredQuerySort } from './query-sort';
import { tableBaselineSort } from './sort-orders';

export type TableRenderPresentation = Omit<
  TableRenderBinding,
  | 'view'
  | 'searchDraft'
  | 'searchOption'
  | 'onsearchoption'
  | 'onsearchdraft'
  | 'onsearch'
  | 'onpage'
  | 'onpagesize'
  | 'onsort'
  | 'onheaderfilter'
>;

export function readTableHeaders(
  ctx: TableControllerContext,
  table: TableComponent,
): ReturnType<typeof tableHeaders> {
  return tableHeaders(currentTableView(ctx, table).predicates);
}

export function readSearchDraft(ctx: TableControllerContext, table: TableComponent): string {
  return ctx.searches.get(table.id) ?? currentTableView(ctx, table).search?.query ?? '';
}

export function readSearchOption(
  ctx: TableControllerContext,
  table: TableComponent,
): string | undefined {
  return tableSearchOption(tableColumns(ctx, table).search, ctx.searchOptions.get(table.id))?.value;
}

export function isColumnEligible(
  ctx: TableControllerContext,
  table: TableComponent,
  column: TableColumn,
): boolean {
  const model = tableColumns(ctx, table);
  if (!model.enabled) {
    return true;
  }
  return tableColumnLeaves(model.component.props.columns).some(
    (item): boolean => columnBindingKey(item.field) === columnBindingKey(column.field),
  );
}

export function projectTableComponent(
  ctx: TableControllerContext,
  table: TableComponent,
): TableComponent {
  return tableColumnPresentation(ctx.page, table, tableConditionContext(ctx)).component;
}

function syncLocalPinnedView(ctx: TableControllerContext, table: TableComponent): void {
  if (!tablePinnedFollowsFilters(table.props)) {
    return;
  }
  ctx.stream()?.syncLocalTableView?.(table.data.main, localTableSession(ctx, table).snapshot());
}

export function syncTableColumns(ctx: TableControllerContext, table: TableComponent): void {
  const original = ctx.declarations.get(table.id) ?? table;
  if (!hasColumnConditions(original.props.columns)) {
    return;
  }
  const model = tableColumns(ctx, table);
  ctx.headers.set(
    table.id,
    Object.fromEntries(
      Object.entries(ctx.headers.get(table.id) ?? {}).filter(([field]): boolean => model.fields.has(field)),
    ),
  );
  ctx.candidates.get(table.id)?.retain(model.fields);
  const option = ctx.searchOptions.get(table.id);
  const search = model.search;
  const optionMissing =
    search &&
    'options' in search &&
    option !== undefined &&
    !search.options.some((item): boolean => item.value === option);
  if (!search || optionMissing) {
    ctx.searches.delete(table.id);
    ctx.searchOptions.set(table.id, search && 'options' in search ? search.options[0].value : '');
  }
  if (!isRemoteTable(ctx, table)) {
    localTableSession(ctx, table).reconcileColumns(model, false);
    syncLocalPinnedView(ctx, table);
  }
}

export function presentTableRows(
  ctx: TableControllerContext,
  table: TableComponent,
  rows: readonly Row[],
  complete = false,
  sortOrders?: SortOrders,
): ReturnType<typeof evaluateTableView> {
  const current = currentTableView(ctx, table);
  const model = tableColumns(ctx, table);
  const baselineSort = tableBaselineSort(table, model.enabled ? model.fields : undefined);
  const result = evaluateTableView(rows, current, complete, { baselineSort, sortOrders });
  if (
    table.props.rowExpansion?.selection &&
    !isRemoteTable(ctx, table) &&
    result.pageIndex !== current.pageIndex
  ) {
    const session = localTableSession(ctx, table);
    session.correct({ ...current, pageIndex: result.pageIndex }, session.generation);
  }
  return result;
}

export function renderTableViewState(
  ctx: TableControllerContext,
  table: TableComponent,
): TableViewState {
  const committed = currentTableView(ctx, table);
  const sort =
    committed.sort.length > 0 ||
    ctx.sortTouched.has(table.id) ||
    hasOrderedDefaultSort(table.props.defaultSort)
      ? committed.sort
      : declaredQuerySort(ctx.page.dataSources[table.data.main], ctx.conditions());
  return {
    legacyCandidateSearch: ctx.compat.legacyCandidateSearch,
    pausedFields: pausedTableFields(ctx, table),
    operationNotice: ctx.notices.get(table.id),
    pageIndex: committed.pageIndex,
    sort,
    searchQuery: committed.search?.query,
    search: committed.search,
    headerFilters: {
      ...renderTableHeaders(tableHeaders(committed.predicates)),
      ...ctx.headers.get(table.id),
    },
  };
}

export function captureTablesState(
  ctx: TableControllerContext,
  sections: Page['sections'],
): {
  views: Record<string, TableViewState>;
  headers: Record<string, ReturnType<typeof readTableHeaders>>;
  pageSizes: Record<string, number>;
} {
  const tables = flattenPageComponents({ sections }).filter(
    (node): node is TableComponent => node.type === 'table',
  );
  for (const table of tables) {
    syncTableColumns(ctx, table);
    if (!isRemoteTable(ctx, table)) {
      syncLocalPinnedView(ctx, table);
    }
    syncTableHierarchy(ctx, table);
  }
  syncAllCandidates(ctx);
  return {
    views: Object.fromEntries(
      tables.map((table): [string, TableViewState] => [table.id, renderTableViewState(ctx, table)]),
    ),
    headers: Object.fromEntries(
      tables.map((table): [string, ReturnType<typeof readTableHeaders>] => [
        table.id,
        readTableHeaders(ctx, table),
      ]),
    ),
    pageSizes: Object.fromEntries(
      tables.map((table): [string, number] => [table.id, currentTableView(ctx, table).pageSize]),
    ),
  };
}

export function selectTableSearchOption(
  ctx: TableControllerContext,
  table: TableComponent,
  value: string,
): void {
  const search = tableColumns(ctx, table).search;
  if (
    !search ||
    !('options' in search) ||
    !search.options.some((option): boolean => option.value === value) ||
    readSearchOption(ctx, table) === value
  ) {
    return;
  }
  ctx.searchOptions.set(table.id, value);
  applyTableSearch(ctx, table, readSearchDraft(ctx, table));
}

export function setTableSearchDraft(
  ctx: TableControllerContext,
  table: TableComponent,
  query: string,
): void {
  const option = readSearchOption(ctx, table);
  if (option !== undefined) {
    ctx.searchOptions.set(table.id, option);
  }
  ctx.searches.set(table.id, query);
  ctx.changed();
}

export function applyTableSearch(
  ctx: TableControllerContext,
  table: TableComponent,
  query: string,
): void {
  const option = readSearchOption(ctx, table);
  const search = tableSearchValue(tableColumns(ctx, table).search, query.trim(), option);
  if (!search) {
    return;
  }
  if (option !== undefined) {
    ctx.searchOptions.set(table.id, option);
  }
  ctx.searches.set(table.id, query);
  if (isRemoteTable(ctx, table)) {
    operateRemoteTable(ctx, table, (): void => ctx.stream()?.setQuerySearch(table.data.main, search));
  } else {
    localTableSession(ctx, table).setSearch(search);
    syncLocalPinnedView(ctx, table);
  }
  ctx.changed();
}

export function setTablePage(
  ctx: TableControllerContext,
  table: TableComponent,
  pageIndex: number,
): void {
  if (!tableColumns(ctx, table).component.props.columns.length) {
    return;
  }
  if (isRemoteTable(ctx, table)) {
    ctx.stream()?.setQueryPage(table.data.main, pageIndex);
  } else {
    localTableSession(ctx, table).setPage(pageIndex);
  }
  ctx.changed();
}

export function setTablePageSize(
  ctx: TableControllerContext,
  table: TableComponent,
  pageSize: number,
): void {
  if (!tableColumns(ctx, table).component.props.columns.length) {
    return;
  }
  if (isRemoteTable(ctx, table)) {
    ctx.stream()?.setQueryPageSize(table.data.main, pageSize);
  } else {
    localTableSession(ctx, table).setPageSize(pageSize);
  }
  ctx.changed();
}

export function applyTableSort(
  ctx: TableControllerContext,
  table: TableComponent,
  sort: TableQueryView['sort'],
): void {
  const model = tableColumns(ctx, table);
  if (model.enabled && sort.some((rule): boolean => !model.fields.has(rule.field))) {
    return;
  }
  if (isRemoteTable(ctx, table)) {
    operateRemoteTable(ctx, table, (): void => {
      ctx.stream()?.setQuerySort(table.data.main, sort);
      ctx.sortTouched.add(table.id);
    });
  } else {
    localTableSession(ctx, table).setSort(sort);
    ctx.sortTouched.add(table.id);
  }
  ctx.changed();
}

function resolveAppliedHeaderFilter(
  value: TableHeaderFilterValue | null,
): ReturnType<typeof normalizeHeaderDraft> {
  if (!value) {
    return undefined;
  }
  const normalized = normalizeHeaderDraft(value);
  if (
    !normalized ||
    (normalized.mode === 'numberRange' &&
      normalized.from === undefined &&
      normalized.to === undefined)
  ) {
    return undefined;
  }
  return normalized;
}

export function applyTableHeaderFilter(
  ctx: TableControllerContext,
  table: TableComponent,
  field: string,
  value: TableHeaderFilterValue | null,
): void {
  const model = tableColumns(ctx, table);
  if (model.enabled && !model.fields.has(field)) {
    return;
  }
  const draft = { ...ctx.headers.get(table.id) };
  if (value === null) {
    delete draft[field];
  } else {
    setOwnEntry(draft, field, value);
  }
  ctx.headers.set(table.id, draft);
  ctx.changed();
  if (!shouldApplyTableHeaderFilter(value)) {
    return;
  }
  const applied = { ...readTableHeaders(ctx, table) };
  const normalized = resolveAppliedHeaderFilter(value);
  if (!normalized) {
    delete applied[field];
  } else {
    setOwnEntry(applied, field, normalized);
  }
  if (isRemoteTable(ctx, table)) {
    operateRemoteTable(ctx, table, (): void =>
      ctx.stream()?.setQueryHeaderFilters(table.data.main, applied, field),
    );
  } else {
    localTableSession(ctx, table).setHeaders(applied);
    syncLocalPinnedView(ctx, table);
    if (value?.mode === 'select' && !isAllSelection(value)) {
      delete draft[field];
    }
  }
  ctx.changed();
}

function clearTableDrafts(ctx: TableControllerContext, tableId: string): void {
  ctx.headers.delete(tableId);
  ctx.searches.delete(tableId);
  ctx.searchOptions.delete(tableId);
}

function isLocalTableFilterAffected(
  ctx: TableControllerContext,
  table: TableComponent,
  changedIds: ReadonlySet<string>,
): boolean {
  if (changedIds.size === 0) {
    return false;
  }
  const sourceAffected = [...conditionSourceIds(ctx.page, table.data.main)].some((id): boolean => {
    const source = ctx.page.dataSources[id];
    const direct = sourceFilterIds(source).some((filterId): boolean => changedIds.has(filterId));
    const computed = source?.compute?.some(
      (op): boolean =>
        (op.op === 'selectField' && changedIds.has(op.filter)) ||
        (op.op === 'timeFill' && 'filter' in op.range && changedIds.has(op.range.filter)),
    );
    return direct || Boolean(computed);
  });
  return (
    sourceAffected ||
    Boolean(
      ctx.page.filters?.some((filter): boolean => filter.type === 'search' && changedIds.has(filter.id)),
    )
  );
}

export function resetTableForFilterChange(
  ctx: TableControllerContext,
  table: TableComponent,
  changedIds: ReadonlySet<string>,
  notify = true,
): boolean {
  if (table.props.rowExpansion?.selection) {
    if (!changedIds.has(table.props.rowExpansion.selection.filter)) {
      return false;
    }
    clearTableDrafts(ctx, table.id);
    resetHierarchyDefault(ctx, table);
    if (notify) {
      ctx.changed();
    }
    return true;
  }
  if (fieldSelectionIds(table.props).some((id): boolean => changedIds.has(id))) {
    ctx.sortTouched.delete(table.id);
    clearTableDrafts(ctx, table.id);
    if (!isRemoteTable(ctx, table)) {
      localTableSession(ctx, table).resetPresentation();
      syncLocalPinnedView(ctx, table);
    }
    if (notify) {
      ctx.changed();
    }
    return true;
  }
  if (isRemoteTable(ctx, table)) {
    return false;
  }
  if (isLocalTableFilterAffected(ctx, table, changedIds)) {
    localTableSession(ctx, table).resetPage();
    if (notify) {
      ctx.changed();
    }
    return true;
  }
  return false;
}

export function resetTableOnFilterChange(
  ctx: TableControllerContext,
  table: TableComponent,
  previous: FilterValues,
  next: FilterValues,
): void {
  resetTableForFilterChange(ctx, table, changedFilters(previous, next));
}

function tableNeedsPresentationSync(
  ctx: TableControllerContext,
  table: TableComponent,
  changedIds: ReadonlySet<string>,
  revisionChanged: boolean,
): boolean {
  if (changedIds.size === 0 && !revisionChanged) {
    return false;
  }
  const original = ctx.declarations.get(table.id) ?? table;
  if (hasColumnConditions(original.props.columns) || ctx.pendingDefaults.has(table.id)) {
    return true;
  }
  return (
    !isRemoteTable(ctx, table) &&
    tablePinnedFollowsFilters(table.props) &&
    isLocalTableFilterAffected(ctx, table, changedIds)
  );
}

/**
 * Reconciles all page tables after a filter state update in a single pass.
 * Returns true only when at least one table state/presentation actually requires full recapture,
 * avoiding O(N^2) / N+1 recaptures for unaffected local tables.
 */
export function reconcileTablesAfterFilterChange(
  ctx: TableControllerContext,
  sections: Page['sections'],
  changedIds: ReadonlySet<string>,
  options: { resetTables: boolean; revisionChanged: boolean },
): boolean {
  const tables = flattenPageComponents({ sections }).filter(
    (node): node is TableComponent => node.type === 'table',
  );
  let needsCapture = false;
  for (const table of tables) {
    if (options.resetTables && resetTableForFilterChange(ctx, table, changedIds, false)) {
      needsCapture = true;
    } else if (tableNeedsPresentationSync(ctx, table, changedIds, options.revisionChanged)) {
      needsCapture = true;
    }
  }
  if (needsCapture) {
    return true;
  }
  if (changedIds.size > 0 || options.revisionChanged) {
    for (const table of tables) {
      syncTableHierarchy(ctx, table);
    }
    syncAllCandidates(ctx);
  }
  return false;
}

export function buildTableRenderBinding(
  ctx: TableControllerContext,
  table: TableComponent,
  presentation: TableRenderPresentation,
): TableRenderBinding {
  const source = ctx.page.dataSources[table.data.main];
  const sortReset =
    source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion'
      ? source.source.ordering.default
      : undefined;
  const searchAllowed = presentation.toolbarEnabled?.search !== false;
  return {
    ...presentation,
    ...computedFailureBinding(ctx, table),
    failureNotice: tableFailureNotice(source),
    sortReset,
    view: renderTableViewState(ctx, table),
    searchDraft: readSearchDraft(ctx, table),
    searchOption: readSearchOption(ctx, table),
    onsearchoption: (value): void => {
      if (searchAllowed) {
        selectTableSearchOption(ctx, table, value);
      }
    },
    onsearchdraft: (query): void => {
      if (searchAllowed) {
        setTableSearchDraft(ctx, table, query);
      }
    },
    onsearch: (query): void => {
      if (searchAllowed) {
        applyTableSearch(ctx, table, query);
      }
    },
    onpage: (index): void => setTablePage(ctx, table, index),
    onpagesize: (size): void => setTablePageSize(ctx, table, size),
    onsort: (sort): void => applyTableSort(ctx, table, sort),
    onheaderfilter: (field, value): void => applyTableHeaderFilter(ctx, table, field, value),
  };
}

export function disposeTableController(ctx: TableControllerContext): void {
  for (const session of ctx.hierarchies.values()) {
    session.dispose();
  }
  ctx.hierarchies.clear();
  for (const session of ctx.candidates.values()) {
    session.dispose();
  }
  ctx.candidates.clear();
  for (const session of ctx.sessions.values()) {
    session.dispose();
  }
  ctx.sessions.clear();
  ctx.sortTouched.clear();
  ctx.headers.clear();
  ctx.searches.clear();
  ctx.searchOptions.clear();
}
