import type { FilterDeclaration, IocHeaderDeclaration, SearchFilterDeclaration } from '@metriccanvas/page/internal';
import { visibleFilterDeclarations } from '../filters/filter-bar';

export interface HeaderFilterGroups {
  primary: FilterDeclaration[];
  overflow: FilterDeclaration[];
  content: FilterDeclaration[];
}

export interface ResolvedHeaderFilterRow {
  key: string;
  title?: string;
  filterIds: string[];
}

export function selectHeaderFilters(
  declarations: readonly FilterDeclaration[],
  filterIds: readonly string[] = [],
): FilterDeclaration[] {
  return filterIds.flatMap((id): FilterDeclaration | never[] => declarations.find((filter): boolean => filter.id === id) ?? []);
}

export function placeHeaderFilterRows(
  declarations: FilterDeclaration[],
  rows: IocHeaderDeclaration['filterRows'],
): { primary: FilterDeclaration[]; filterRows?: ResolvedHeaderFilterRow[] } {
  if (!rows) {
    return { primary: declarations };
  }
  const visibleIds = new Set(declarations.map((filter): string => filter.id));
  const filterRows = rows.flatMap((row): Array<{ key: string; title: string | undefined; filterIds: string[] }> => {
    const filterIds = row.filterIds.filter((id): boolean => visibleIds.has(id));
    return filterIds.length > 0 ? [{ key: row.filterIds[0], title: row.title, filterIds }] : [];
  });
  const moved = new Set(filterRows.flatMap((row): string[] => row.filterIds));
  return { primary: declarations.filter((filter): boolean => !moved.has(filter.id)), filterRows };
}

const STANDARD_INLINE_LIMIT = 5;
const STANDARD_PRIMARY_COUNT = 4;

/**
 * 标准 dashboard 工具栏的信息架构策略。
 *
 * 少量筛选全部常驻；密集筛选把 search 还给内容区，其余条件保留前四项，
 * 剩余条件交给工具栏披露层。compact 是只读单行呈现，保持全部可见声明，
 * 不复用标准工具栏策略。
 */
export function headerFilterGroups(
  declarations: readonly FilterDeclaration[],
  variant?: 'compact',
): HeaderFilterGroups {
  const visible = visibleFilterDeclarations(declarations);
  if (variant === 'compact' || visible.length <= STANDARD_INLINE_LIMIT) {
    return { primary: visible, overflow: [], content: [] };
  }
  const content = visible.filter(
    (declaration): declaration is SearchFilterDeclaration => declaration.type === 'search',
  );
  const toolbar = visible.filter(
    (declaration): declaration is Exclude<FilterDeclaration, SearchFilterDeclaration> =>
      declaration.type !== 'search',
  );
  if (toolbar.length <= STANDARD_INLINE_LIMIT) {
    return { primary: toolbar, overflow: [], content };
  }
  return {
    primary: toolbar.slice(0, STANDARD_PRIMARY_COUNT),
    overflow: toolbar.slice(STANDARD_PRIMARY_COUNT),
    content,
  };
}
