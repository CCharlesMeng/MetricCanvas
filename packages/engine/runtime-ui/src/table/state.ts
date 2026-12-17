import { sourceFilterIds } from '@metriccanvas/page/internal';
import type { Page } from '@metriccanvas/page';
import {
  flattenPageComponents,
  conditionSourceIds,
  type Row,
  type TableHeaderFilters,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../../../runtime/src';
import type { TableHeaderFilterValue, TableViewState } from '../../../widgets/src/internal';
import { changedFilters } from '../filters/filter-changes';
export { changedFilters } from '../filters/filter-changes';
/** 全页筛选改变只归一受影响表的页码；Tab 的排序、局部筛选继续归页面实例持有。 */
export function resetFilteredTablePages(
  page: Page,
  views: Record<string, TableViewState>,
  previous: FilterValues,
  next: FilterValues,
): Record<string, TableViewState> {
  const changed = changedFilters(previous, next);
  if (changed.size === 0) {
    return views;
  }
  const result = { ...views };
  for (const component of flattenPageComponents(page)) {
    if (component.type !== 'table') {
      continue;
    }
    const view = views[component.id];
    if (!view || view.pageIndex === 0) {
      continue;
    }
    const sources = conditionSourceIds(page, component.data.main);
    const queryAffected = [...sources].some((id): boolean => {
      const source = page.dataSources[id];
      return (
        sourceFilterIds(source).some((filter): boolean => changed.has(filter)) ||
        (source?.compute ?? []).some((op): boolean =>
          op.op === 'selectField'
            ? changed.has(op.filter)
            : op.op === 'timeFill' && 'filter' in op.range && changed.has(op.range.filter),
        )
      );
    });
    const localSearchAffected =
      component.props.pagination?.mode !== 'query' &&
      (page.filters ?? []).some((filter): boolean => filter.type === 'search' && changed.has(filter.id));
    if (queryAffected || localSearchAffected) {
      result[component.id] = { ...view, pageIndex: 0 };
    }
  }
  return result;
}
export { sortTableRows } from '@metriccanvas/data-execution/runtime';
import { filterTableRowsByHeaders as evaluate } from '@metriccanvas/data-execution/runtime';
import { normalizeHeaderDraft } from './controller';

type HeaderInput = TableHeaderFilters[string] | TableHeaderFilterValue;

function isNormalizedHeaderInput(value: HeaderInput): boolean {
  if (value.mode !== 'numberRange') {
    return true;
  }
  if (typeof value.from === 'number' || typeof value.to === 'number') {
    return true;
  }
  return value.from === undefined && value.to === undefined;
}

export function filterTableRowsByHeaders(
  rows: readonly Row[],
  filters: TableHeaderFilters | Readonly<Record<string, TableHeaderFilterValue>>,
): Row[] {
  const normalized = Object.fromEntries(
    Object.entries<HeaderInput>(filters).flatMap(([field, value]): [] | [[string, HeaderInput]] => {
      if (value.mode === 'select' && 'all' in value && value.all) {
        return [];
      }
      if (isNormalizedHeaderInput(value)) {
        return [[field, value]];
      }
      const applied = normalizeHeaderDraft(value as TableHeaderFilterValue);
      return applied ? [[field, applied]] : [];
    }),
  );
  return evaluate(rows, normalized as TableHeaderFilters);
}
