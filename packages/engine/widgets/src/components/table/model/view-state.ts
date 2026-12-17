export type { TableSortRule } from '@metriccanvas/page/internal';
import type { TableSortRule } from '@metriccanvas/page/internal';

/** 表头筛选当前值:日期范围允许单端草稿,由壳决定何时写入查询通道。 */
export type TableHeaderFilterValue =
  | { mode: 'isNull' }
  | { mode: 'select'; values: Array<string | number>; all?: true }
  | { mode: 'dateRange'; from: string; to: string }
  | { mode: 'numberRange'; from: string; to: string };

/** 表格视图状态:由运行时/壳持有,组件只显示当前值并上抛变更。 */
export interface TableViewState {
  legacyCandidateSearch?: boolean;
  operationNotice?: string;
  /** Runtime capability state; never part of the page JSON. */
  pausedFields?: readonly string[];
  /** Submitted literal search; draft input is held separately by the runtime. */
  searchQuery?: string;
  search?: NonNullable<import('@metriccanvas/page/internal').TableQueryView['search']>;
  /** 当前页码(0 起)；查询分页的总页数由 totalCount 派生。 */
  pageIndex: number;
  /** 多列排序,数组序即优先级 */
  sort: TableSortRule[];
  /** 表头筛选当前值,key = 列 field;日期范围可包含单端草稿 */
  headerFilters: Record<string, TableHeaderFilterValue>;
}

/** 声明排序完整进入初始视图;是否可点击排序只影响组件交互,不改变查询语义。 */
export function initialTableSort(orderBy?: readonly TableSortRule[]): TableSortRule[] {
  return (orderBy ?? []).map((rule): { field: string; direction: 'asc' | 'desc' } => ({ ...rule }));
}

function isValidNumberRange(
  value: Extract<TableHeaderFilterValue, { mode: 'numberRange' }>,
): boolean {
  const from = value.from.trim() ? Number(value.from) : undefined;
  const to = value.to.trim() ? Number(value.to) : undefined;
  if (from !== undefined && !Number.isFinite(from)) {
    return false;
  }
  if (to !== undefined && !Number.isFinite(to)) {
    return false;
  }
  return from === undefined || to === undefined || from <= to;
}

/** select、完整日期范围和清空可立即写入查询;单端日期范围仅用于界面回显。 */
export function shouldApplyTableHeaderFilter(value: TableHeaderFilterValue | null): boolean {
  if (value === null || value.mode === 'isNull' || value.mode === 'select') {
    return true;
  }
  if (value.mode === 'numberRange') {
    return isValidNumberRange(value);
  }
  return value.from.length > 0 && value.to.length > 0;
}

/** 单页数据隐藏页码、跳页和上下页；页大小选择器独立保留。 */
export function shouldShowTablePaginationControls(totalCount: number, pageSize: number): boolean {
  return totalCount > pageSize;
}

export interface TablePaginationState {
  pageSize: number;
  totalCount: number;
}
export interface TableSelectedCell {
  rowIndex: number;
  columnField: string;
}

export interface TableColumnCandidates {
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'unavailable' | 'error';
  candidates: Array<{ value: string | number; label: string }>;
  search: string;
  totalCount?: number;
  error?: import('@metriccanvas/page/internal').QueryError;
}

/** Keep the supplied order while placing the displayed placeholder last. */
export function placeholderOptionsLast<T>(
  options: readonly T[],
  label: (option: T) => string,
): T[] {
  return [...options].sort(
    (a, b): number => Number(label(a).trim() === '--') - Number(label(b).trim() === '--'),
  );
}
