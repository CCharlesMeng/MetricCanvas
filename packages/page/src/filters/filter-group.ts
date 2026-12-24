import { queryFilterIds } from './amount-filter';
import { filterDependencies } from './filter-dependencies';
import { fieldSelectionIds } from '../fields/field-selection';
import { querySelectors } from '../query/query-selection';
import {
  flattenPageComponents,
  walkPageComponents,
  walkDocumentComponents,
} from '../components/component-walk';
import type { FilterDeclaration, DimensionFilterDeclaration } from './filter';
import type { Page, Component, FilterGroupComponent } from '../page';
import type { TypedError } from '../errors';

export function filterGroupOptions(page: {
  sections: ReadonlyArray<{ components: readonly Component[] }>;
  detailViews?: ReadonlyArray<{ components: readonly Component[] }>;
}): Map<string, readonly string[]> {
  return new Map(
    flattenPageComponents(page).flatMap((component): [] | [readonly [string, string[]]] =>
      component.type === 'filterGroup' && component.props.options
        ? [
            [
              component.props.filterId,
              component.props.options.map((option): string => option.value),
            ] as const,
          ]
        : [],
    ),
  );
}

export function optionalFilterGroupIds(page: Page): Set<string> {
  const locked = new Set([...querySelectors(page).keys(), ...fieldSelectionIds(page)]);
  return new Set(
    flattenPageComponents(page).flatMap((component): string[] =>
      component.type === 'filterGroup' &&
      component.props.display === 'select' &&
      Boolean(component.props.options) &&
      !locked.has(component.props.filterId)
        ? [component.props.filterId]
        : [],
    ),
  );
}

/** Single-source forbidden keys for fixed-option filterGroup dimension filters. */
export const FILTER_GROUP_FORBIDDEN_KEYS = [
  'hierarchy',
  'dependsOn',
  'candidateContext',
  'clearOnChangeOf',
  'options',
  'selection',
  'initialParam',
  'candidateWindow',
] as const;

export const FILTER_GROUP_FIXED_FORBIDDEN_KEYS = [
  ...FILTER_GROUP_FORBIDDEN_KEYS,
  'candidates',
] as const;

function conflictingFixedFilterKeys(filter?: FilterDeclaration): string[] {
  if (!filter || filter.type !== 'dimension') {
    return [];
  }
  return FILTER_GROUP_FIXED_FORBIDDEN_KEYS.filter((key): boolean => key in filter);
}

function isIndependentDimension(
  filter?: FilterDeclaration,
): filter is Extract<FilterDeclaration, { type: 'dimension' }> {
  if (!filter || filter.type !== 'dimension') {
    return false;
  }
  return !FILTER_GROUP_FORBIDDEN_KEYS.some((key): boolean => key in filter);
}

function isInvalidCandidateFilterGroup(
  control: FilterGroupComponent['props'],
  declaration?: FilterDeclaration,
): boolean {
  if (control.options) {
    return false;
  }
  if (declaration?.type !== 'dimension' || !declaration.candidates) {
    return true;
  }
  return control.display !== 'select';
}

/** Placement owns the control; query filterBindings alone own the affected sources. */
export function filterGroupErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const owners = new Set<string>();
  const optionalIds = optionalFilterGroupIds(page);
  const error = (path: string, message: string, details?: Partial<TypedError>): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message, ...details });
  walkPageComponents(page, (component, path): void => {
    if (component.type !== 'filterGroup') {
      return;
    }
    const control = component.props;
    const location = `${path}/props`;
    if (page.layout !== 'dashboard' || path.startsWith('/detailViews/')) {
      error(path, '筛选按钮组只用于 Dashboard 正文或组合卡');
    }
    const declaration = page.filters?.find((filter): boolean => filter.id === control.filterId);
    if (isInvalidCandidateFilterGroup(control, declaration)) {
      error(location, '数据源候选控件必须使用 select 并引用声明 candidates 的维度筛选器');
    }
    if (control.options && (!isIndependentDimension(declaration) || declaration.candidates)) {
      const conflicts = conflictingFixedFilterKeys(declaration);
      const conflictSuffix = conflicts.length > 0 ? `（冲突字段：${conflicts.join(', ')}）` : '';
      error(
        `${location}/filterId`,
        `筛选按钮组必须引用独立、非层级的维度筛选器，固定选项由组件声明，初值由 default 声明${conflictSuffix}`,
        conflicts.length > 0
          ? {
              hint: `请从顶层 filters 中移除冲突字段 ${conflicts.join(', ')}，仅保留 id/type/dimension/label/default`,
            }
          : undefined,
      );
      return;
    }
    if (declaration?.type !== 'dimension') {
      return;
    }
    if (owners.has(declaration.id)) {
      error(`${location}/filterId`, '同一个筛选器只能声明一个筛选按钮组');
    }
    owners.add(declaration.id);
    errors.push(...fixedGroupErrors(page, control, declaration, location, optionalIds));
    if (
      !Object.values(page.dataSources).some(
        (source): boolean =>
          source.source.type === 'query' &&
          queryFilterIds(source.source.query).includes(declaration.id),
      )
    ) {
      error(location, '筛选按钮组需要至少一个查询通过 filterBindings 或查询模式消费');
    }
  });
  return errors;
}

const LEGACY_CHART_FILTER_TYPES = new Set(['barChart', 'lineChart', 'pieChart', 'mapChart']);

function hasObsoleteChartFilter(component: Record<string, unknown>): boolean {
  if (!LEGACY_CHART_FILTER_TYPES.has(String(component.type))) {
    return false;
  }
  return Boolean(
    component.props && typeof component.props === 'object' && 'filter' in component.props,
  );
}

/** Old declarations are rejected with a migration hint, never silently reinterpreted. */
export function obsoleteChartFilterErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (hasObsoleteChartFilter(component)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/props/filter`,
        message:
          '旧图表 props.filter 已移除，请迁移为独立 filterGroup 组件，并保留原 filterId、options、default 和 filterBindings',
      });
    }
  });
  return errors;
}

function isValidFixedGroupDefault(
  declaration: DimensionFilterDeclaration,
  values: readonly string[],
  optional: boolean,
): boolean {
  if (optional && (!declaration.default || declaration.default.length === 0)) {
    return true;
  }
  return declaration.default?.length === 1 && values.includes(declaration.default[0]);
}

function fixedGroupErrors(
  page: Page,
  control: FilterGroupComponent['props'],
  declaration: DimensionFilterDeclaration,
  location: string,
  optionalIds: ReadonlySet<string>,
): TypedError[] {
  if (!control.options) {
    return [];
  }
  const errors: TypedError[] = [];
  const error = (path: string, message: string): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message });
  const values = control.options.map((option): string => option.value);
  if (new Set(values).size !== values.length) {
    error(`${location}/options`, '筛选按钮组选项的 value 不得重复');
  }
  if (!isValidFixedGroupDefault(declaration, values, optionalIds.has(declaration.id))) {
    error(`${location}/filterId`, '筛选按钮组 default 必须是候选项中的一个值');
  }
  if (
    page.filters?.some((filter): boolean => filterDependencies(filter).includes(declaration.id))
  ) {
    error(`${location}/filterId`, '固定筛选按钮组不能驱动其他筛选器的级联');
  }
  return errors;
}
