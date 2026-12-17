import {
  automaticQueryPageSize,
  type compileSources,
  defaultSourceView,
  initialTableViews,
  tableColumnPresentation,
} from '@metriccanvas/data-execution/runtime';
import {
  type ConditionContext,
  type DataSnapshot,
  flattenPageComponents,
  hasColumnConditions,
  isPagedJoinQuery,
  type Page,
  type QueryDataSource,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import type { TableSession } from './table-session';

/** 解析单个查询数据源的初始表格视图，优先复用已恢复视图。 */
export function initialTableView(
  page: Page,
  id: string,
  views: ReadonlyMap<string, TableQueryView>,
  limit?: number,
): TableQueryView {
  return views.get(id) ?? defaultSourceView(page, id, limit);
}

/** 自动分页查询按初始快照纠正默认页大小。 */
export function correctInitialTablePageSize(
  id: string,
  source: Page['dataSources'][string],
  compiled: ReturnType<typeof compileSources>,
  sessions: ReadonlyMap<string, TableSession>,
  initial?: DataSnapshot,
): void {
  if (!compiled.automatic.has(id) || source.source.type !== 'query') {
    return;
  }
  const size = automaticQueryPageSize(source as QueryDataSource, initial);
  const session = sessions.get(id);
  if (!size || !session) {
    return;
  }
  compiled.limits.set(id, size);
  session.correct({ ...session.snapshot(), pageSize: size }, session.generation);
}

/** 待初始化默认视图就绪后写入对应 TableSession 并返回变更源 ID。 */
export function initializePendingTableDefaults(
  page: Page,
  sessions: ReadonlyMap<string, TableSession>,
  pending: Set<string>,
  context: ConditionContext,
  {
    limits,
    restored,
  }: { limits: ReadonlyMap<string, number>; restored: ReadonlyMap<string, TableQueryView> },
): Set<string> {
  if (!pending.size) {
    return new Set();
  }
  const next = initialTableViews(page, context, restored, limits);
  const changed = new Set<string>();
  for (const id of pending) {
    if (next.pending.has(id)) {
      continue;
    }
    const view = next.views.get(id);
    if (view) {
      sessions.get(id)?.initializeDefaults(view, next.defaults.get(id));
    }
    pending.delete(id);
    changed.add(id);
  }
  return changed;
}

/** 限制组合分页查询单页行数上限，避免超出后端合约。 */
export function canSetQueryPageSize(page: Page, id: string, value: number): boolean {
  const type = page.dataSources[id]?.source.type;
  return !((type === 'pagedJoin' || type === 'pagedUnion') && value > 1000);
}

function defaultCompositeOrdering(
  source?: Page['dataSources'][string],
): ReadonlyArray<{ field: string; direction: 'asc' | 'desc' }> | undefined {
  if (source?.source.type === 'pagedUnion') {
    return source.source.ordering.default;
  }
  if (source?.source.type === 'pagedJoin' && !isPagedJoinQuery(source.source)) {
    return source.source.ordering.default;
  }
  return undefined;
}

/** 校验并归一表格查询排序变更（组合源按 sortableFields 拦截并按需回落默认排序）。 */
export function resolveQuerySortUpdate(
  page: Page,
  id: string,
  value: ReadonlyArray<{ field: string; direction: 'asc' | 'desc' }>,
): Array<{ field: string; direction: 'asc' | 'desc' }> | undefined {
  const source = page.dataSources[id];
  const sortable =
    source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion'
      ? source.source.ordering.sortableFields
      : undefined;
  if (sortable != null && value.some((rule): boolean => !sortable.includes(rule.field))) {
    return undefined;
  }
  const resolved = value.length > 0 ? value : (defaultCompositeOrdering(source) ?? value);
  return resolved.map((rule): { field: string; direction: 'asc' | 'desc' } => ({ ...rule }));
}

/** Reconcile source-owned sessions before the orchestrator captures any effective query. */
export function reconcileTableSources(
  page: Page,
  sessions: ReadonlyMap<string, TableSession>,
  context: ConditionContext,
): Set<string> {
  const changed = new Set<string>();
  for (const table of flattenPageComponents(page)) {
    if (table.type !== 'table' || !hasColumnConditions(table.props.columns)) {
      continue;
    }
    const source = page.dataSources[table.data.main]?.source;
    if (
      source?.type === 'inline' ||
      (source?.type === 'query' && source.resultScope === 'complete')
    ) {
      continue;
    }
    const columns = tableColumnPresentation(page, table, context);
    if (sessions.get(table.data.main)?.reconcileColumns(columns, false)) {
      changed.add(table.data.main);
    }
  }
  return changed;
}
