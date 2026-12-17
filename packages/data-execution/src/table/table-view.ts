import {
  type FieldValue,
  rowCellFallback,
  tablePredicates,
  type Row,
  type TableDefaultSortRule,
  type TableQueryView,
  type TablePredicate,
  type TableHeaderFilters,
} from '@metriccanvas/page/internal';
import { lookupSortOrderRank, type SortOrders } from './sort-orders';

/** Empty groups stay last independently of direction; ties retain stable input order. */
export function sortTableRows(
  rows: readonly Row[],
  rules: readonly TableDefaultSortRule[],
  sortOrders?: SortOrders,
): Row[] {
  if (!rules.length) {
    return [...rows];
  }
  return [...rows].sort((left, right): number => {
    for (const rule of rules) {
      const compared = compareTableCells(left, right, rule, sortOrders);
      if (compared) {
        return compared;
      }
    }
    return 0;
  });
}
function emptySortValue(value: unknown): boolean {
  if (value == null) {
    return true;
  }
  if (typeof value === 'number') {
    return !Number.isFinite(value);
  }
  return typeof value === 'string' && /^(?:[-–—]+)?$/.test(value.trim());
}
function sortCellGroup(value: FieldValue, hasFallback: boolean): number {
  if (emptySortValue(value)) {
    return 2;
  }
  return hasFallback ? 1 : 0;
}

function sortCell(row: Row, field: string): { value: FieldValue; group: number } {
  const fallback = rowCellFallback(row, field);
  const value = fallback ? String(fallback.raw) : row[field];
  return { value, group: sortCellGroup(value, Boolean(fallback)) };
}
function compareOrderedValues(
  a: unknown,
  b: unknown,
  order: string,
  direction?: 'asc' | 'desc',
  sortOrders?: SortOrders,
): number {
  const rankA = lookupSortOrderRank(sortOrders ?? null, order, a);
  const rankB = lookupSortOrderRank(sortOrders ?? null, order, b);
  if (rankA !== undefined && rankB !== undefined) {
    const diff = rankA - rankB;
    return direction === 'desc' ? -diff : diff;
  }
  if (rankA !== undefined) {
    return -1;
  }
  if (rankB !== undefined) {
    return 1;
  }
  return 0;
}
function compareNonNullValues(a: NonNullable<FieldValue>, b: NonNullable<FieldValue>): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compareTableCells(
  left: Row,
  right: Row,
  rule: TableDefaultSortRule,
  sortOrders?: SortOrders,
): number {
  if ('order' in rule && !(sortOrders && Object.hasOwn(sortOrders, rule.order))) {
    return 0;
  }
  const a = sortCell(left, rule.field);
  const b = sortCell(right, rule.field);
  if (a.group !== b.group) {
    return a.group - b.group;
  }
  if (a.group === 2 || a.value == null || b.value == null) {
    return 0;
  }
  if ('order' in rule) {
    return compareOrderedValues(a.value, b.value, rule.order, rule.direction, sortOrders);
  }
  const comparison = compareNonNullValues(a.value, b.value);
  return rule.direction === 'desc' ? -comparison : comparison;
}
export function filterTableRows(
  rows: readonly Row[],
  predicates: readonly TablePredicate[],
): Row[] {
  return rows.filter((row): boolean =>
    predicates.every((p): boolean => {
      const value = row[p.field];
      if (p.op === 'isNull') {
        return value == null;
      }
      if (p.op === 'in') {
        return p.values.some((v): boolean => v === value);
      }
      if (value == null) {
        return false;
      }
      if (p.op === 'dateRange') {
        return (!p.from || String(value) >= p.from) && (!p.to || String(value) <= p.to);
      }
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (p.op === 'gte' ? value >= p.value : value <= p.value)
      );
    }),
  );
}
export function filterTableRowsByHeaders(rows: readonly Row[], filters: TableHeaderFilters): Row[] {
  return filterTableRows(rows, tablePredicates(filters));
}
export function searchTableRows(
  rows: readonly Row[],
  fields: readonly string[],
  query = '',
  match?: 'equals',
): Row[] {
  const term = query.trim();
  if (!term) {
    return [...rows];
  }
  return rows.filter((row): boolean =>
    fields.some(
      (field): boolean =>
        typeof row[field] === 'string' &&
        (match === 'equals'
          ? row[field] === term
          : row[field].toLowerCase().includes(term.toLowerCase())),
    ),
  );
}
export interface EvaluateTableViewOptions {
  baselineSort?: readonly TableDefaultSortRule[];
  sortOrders?: SortOrders;
}
export function evaluateTableView(
  rows: readonly Row[],
  view: TableQueryView,
  complete = false,
  options?: EvaluateTableViewOptions,
): { rows: Row[]; totalCount: number; pageIndex: number } {
  const activeSort: readonly TableDefaultSortRule[] =
    view.sort.length > 0 ? view.sort : (options?.baselineSort ?? []);
  const matching = sortTableRows(
    searchTableRows(
      filterTableRows(rows, view.predicates),
      view.search?.fields ?? [],
      view.search?.query,
      view.search?.match,
    ),
    activeSort,
    options?.sortOrders,
  );
  const totalCount = matching.length;
  const pageIndex = Math.min(
    view.pageIndex,
    Math.max(0, Math.ceil(totalCount / view.pageSize) - 1),
  );
  return {
    rows: complete
      ? matching
      : matching.slice(pageIndex * view.pageSize, (pageIndex + 1) * view.pageSize),
    totalCount,
    pageIndex,
  };
}
