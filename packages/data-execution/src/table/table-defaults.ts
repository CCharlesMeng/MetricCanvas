import {
  normalizeTableSelectValues,
  normalizeTableSelectView,
  evaluateCondition,
  flattenPageComponents,
  hasHeaderDefaults,
  hasOrderedDefaultSort,
  headerDefaultValues,
  mainColumnField,
  tableColumnLeaves,
  tableDefaultsRemote,
  type ConditionContext,
  type Page,
  type TableColumnNode,
  type TableComponent,
  type TableQueryView,
  type TableSortRule,
} from '@metriccanvas/page/internal';
import { defaultSourceView } from '../source-program/session';
import { tableColumnPresentation } from '../presentation/table-presentation';

/** Pending facts must settle before a new default-bearing table can read. */
export function tableDefaultInputsPending(
  columns: readonly TableColumnNode[],
  context: ConditionContext,
): boolean {
  return columns.some((column): boolean => {
    if (!hasHeaderDefaults([column])) {
      return false;
    }
    const result = evaluateCondition(column.visibleWhen, context);
    if (result.status === 'pending' || result.status === 'error') {
      return true;
    }
    if (result.status === 'deny') {
      return false;
    }
    return column.kind === 'group' && tableDefaultInputsPending(column.children, context);
  });
}
export function defaultTableView(
  page: Page,
  table: TableComponent,
  context: ConditionContext,
  base: TableQueryView,
): TableQueryView {
  const columns = tableColumnPresentation(page, table, context).component.props.columns;
  const predicates: TableQueryView['predicates'] = tableColumnLeaves(columns).flatMap(
    (column): TableQueryView['predicates'] => {
      const values = normalizeTableSelectValues(column, headerDefaultValues(column, page));
      const field = mainColumnField(column.field);
      return values.length > 0 && field !== undefined
        ? [{ field, op: 'in' as const, values: [...values] }]
        : [];
    },
  );
  const sort: TableSortRule[] = hasOrderedDefaultSort(table.props.defaultSort)
    ? structuredClone(base.sort)
    : structuredClone((table.props.defaultSort as TableSortRule[] | undefined) ?? base.sort);
  return { ...structuredClone(base), sort, predicates };
}
interface InitialTableViews {
  views: Map<string, TableQueryView>;
  defaults: Map<string, TableQueryView>;
  pending: Set<string>;
}

/** Complete replacement preserves an explicitly restored empty view. */
export function initialTableViews(
  page: Page,
  context: ConditionContext,
  restored: ReadonlyMap<string, TableQueryView> = new Map(),
  limits: ReadonlyMap<string, number> = new Map(),
): InitialTableViews {
  const views = new Map(restored);
  const defaults = new Map<string, TableQueryView>();
  const pending = new Set<string>();
  for (const table of flattenPageComponents(page)) {
    if (table.type !== 'table' || !tableDefaultsRemote(page, table)) {
      continue;
    }
    const id = table.data.main;
    const previous = restored.get(id);
    if (previous) {
      views.set(id, normalizeTableSelectView(page, id, table.props.columns, previous));
    }
    if (!hasHeaderDefaults(table.props.columns)) {
      continue;
    }
    if (tableDefaultInputsPending(table.props.columns, context)) {
      pending.add(id);
      continue;
    }
    const baseline = defaultTableView(
      page,
      table,
      context,
      defaultSourceView(page, id, limits.get(id)),
    );
    defaults.set(id, baseline);
    if (!previous) {
      views.set(id, baseline);
    }
  }
  return { views, defaults, pending };
}
export function remoteHeaderDefaultSources(page: Page): Set<string> {
  return new Set(
    flattenPageComponents(page).flatMap((table): string[] =>
      table.type === 'table' &&
      tableDefaultsRemote(page, table) &&
      hasHeaderDefaults(table.props.columns)
        ? [table.data.main]
        : [],
    ),
  );
}
