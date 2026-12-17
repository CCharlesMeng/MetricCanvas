import {
  affectedSourceIds,
  conditionSourceIds,
  fieldSelectionIds,
  flattenPageComponents,
  nativeSourceFilterIds,
  type Page,
  sourceFilterIds,
  type TableComponent,
  type TableQueryView,
  tablePinnedFollowsFilters,
  tablePinnedSlots,
} from '@metriccanvas/page/internal';

export type TableFilterResetAction = 'none' | 'hierarchy' | 'presentation' | 'page';

export interface TableFilterResetDecision {
  action: TableFilterResetAction;
  pinnedFollowSourceIds: string[];
}

export interface PageTableFilterResetOptions {
  sourceIds?: ReadonlySet<string>;
  hasMembershipCandidates?: boolean;
}

export interface PageTableFilterResetPlan {
  presentationResetSourceIds: Set<string>;
  pinnedFollowSourceIds: Set<string>;
  directInvalidationSourceIds: Set<string>;
  pageResetSourceIds: Set<string>;
}

/** 构造置顶跟随判定键，仅比较表头谓词与工具栏搜索条件。 */
export function pinnedFilterKey(view: Pick<TableQueryView, 'predicates' | 'search'>): string {
  return JSON.stringify([view.predicates, view.search ?? null]);
}

/** 按页面当前结构解析随主表筛选条件联动的置顶数据源 ID（不缓存整页索引）。 */
export function pinnedFollowSourceIds(page: Page, mainId: string): string[] {
  const ids = new Set<string>();
  for (const component of flattenPageComponents(page)) {
    if (
      component.type !== 'table' ||
      component.data.main !== mainId ||
      !tablePinnedFollowsFilters(component.props)
    ) {
      continue;
    }
    for (const slot of tablePinnedSlots(component.props)) {
      const sourceId = component.data[slot];
      if (sourceId) {
        ids.add(sourceId);
      }
    }
  }
  return [...ids];
}

function hasChangedFieldSelection(
  table: TableComponent,
  changedFilterIds: ReadonlySet<string>,
): boolean {
  return fieldSelectionIds(table.props).some((id): boolean => changedFilterIds.has(id));
}

function isSourceComputeAffected(
  source: Page['dataSources'][string] | undefined,
  changedFilterIds: ReadonlySet<string>,
): boolean {
  return Boolean(
    source?.compute?.some(
      (op): boolean =>
        (op.op === 'selectField' && changedFilterIds.has(op.filter)) ||
        (op.op === 'timeFill' &&
          'filter' in op.range &&
          changedFilterIds.has(op.range.filter)),
    ),
  );
}

/** 判定单表的主数据源依赖链或页面搜索筛选是否受本轮筛选变更影响。 */
export function isTableSourceFilterAffected(
  page: Page,
  mainId: string,
  changedFilterIds: ReadonlySet<string>,
): boolean {
  if (changedFilterIds.size === 0) {
    return false;
  }
  const sourceAffected = [...conditionSourceIds(page, mainId)].some((id): boolean => {
    const source = page.dataSources[id];
    return (
      sourceFilterIds(source).some((filterId): boolean => changedFilterIds.has(filterId)) ||
      isSourceComputeAffected(source, changedFilterIds)
    );
  });
  return (
    sourceAffected ||
    Boolean(
      page.filters?.some(
        (filter): boolean => filter.type === 'search' && changedFilterIds.has(filter.id),
      ),
    )
  );
}

/** 单表筛选重置决策：唯一权威入口，供统一运行时与 UI 表格控制器共享。 */
export function resolveTableFilterReset(
  page: Page,
  table: TableComponent,
  changedFilterIds: ReadonlySet<string>,
): TableFilterResetDecision {
  if (changedFilterIds.size === 0) {
    return { action: 'none', pinnedFollowSourceIds: [] };
  }
  if (table.props.rowExpansion?.selection) {
    return {
      action: changedFilterIds.has(table.props.rowExpansion.selection.filter)
        ? 'hierarchy'
        : 'none',
      pinnedFollowSourceIds: [],
    };
  }
  if (hasChangedFieldSelection(table, changedFilterIds)) {
    return {
      action: 'presentation',
      pinnedFollowSourceIds: pinnedFollowSourceIds(page, table.data.main),
    };
  }
  if (isTableSourceFilterAffected(page, table.data.main, changedFilterIds)) {
    return { action: 'page', pinnedFollowSourceIds: [] };
  }
  return { action: 'none', pinnedFollowSourceIds: [] };
}

/** 页面级筛选重置与失效计划：统一判定展示态重置、置顶跟随、直接失效及需回首页的数据源集合。 */
export function resolvePageTableFilterReset(
  page: Page,
  changedFilterIds: ReadonlySet<string>,
  options: PageTableFilterResetOptions = {},
): PageTableFilterResetPlan {
  const presentationResetSourceIds = new Set<string>();
  const pinnedIds = new Set<string>();
  const directInvalidationSourceIds = new Set<string>();
  if (changedFilterIds.size === 0) {
    return {
      presentationResetSourceIds,
      pinnedFollowSourceIds: pinnedIds,
      directInvalidationSourceIds,
      pageResetSourceIds: new Set<string>(),
    };
  }
  const sourceIds = options.sourceIds ?? new Set(Object.keys(page.dataSources));
  const hasMembershipCandidates = options.hasMembershipCandidates ?? false;
  for (const id of sourceIds) {
    const affected = [...conditionSourceIds(page, id)].some((key): boolean =>
      nativeSourceFilterIds(page, key, hasMembershipCandidates).some((filterId): boolean =>
        changedFilterIds.has(filterId),
      ),
    );
    if (affected) {
      directInvalidationSourceIds.add(id);
    }
  }
  for (const component of flattenPageComponents(page)) {
    if (component.type !== 'table' || !hasChangedFieldSelection(component, changedFilterIds)) {
      continue;
    }
    presentationResetSourceIds.add(component.data.main);
    directInvalidationSourceIds.add(component.data.main);
    for (const pinnedId of pinnedFollowSourceIds(page, component.data.main)) {
      pinnedIds.add(pinnedId);
      directInvalidationSourceIds.add(pinnedId);
    }
  }
  const pageResetSourceIds = affectedSourceIds(
    page.dataSources,
    directInvalidationSourceIds,
    false,
  );
  return {
    presentationResetSourceIds,
    pinnedFollowSourceIds: pinnedIds,
    directInvalidationSourceIds,
    pageResetSourceIds,
  };
}
