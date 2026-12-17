import type { FilterDeclaration, DimensionFilterDeclaration } from './filter';
import type { TypedError } from '../errors';

/** One graph for invalidation; only candidateDependencies contribute candidate constraints. */
export function candidateDependencies(filter: FilterDeclaration): string[] {
  if (filter.type !== 'dimension') {
    return [];
  }
  return [
    ...(filter.dependsOn ? [filter.dependsOn] : []),
    ...(filter.candidateContext?.filterIds ?? []),
  ];
}
export function filterDependencies(filter: FilterDeclaration): string[] {
  return [...candidateDependencies(filter), ...(filter.clearOnChangeOf ?? [])];
}
/** A default rule depends on its controller for query execution, not for candidate loading. */
export function filterExecutionDependencies(filter: FilterDeclaration): string[] {
  const dependencies = filterDependencies(filter);
  if (filter.type === 'dimension' && filter.defaultWhen) {
    dependencies.push(filter.defaultWhen.filter);
  }
  return dependencies;
}
export function matchingDimensionDefault(
  filter: DimensionFilterDeclaration,
  selected?: readonly string[],
): string[] | undefined {
  const condition = filter.defaultWhen;
  if (condition && selected?.some((value): boolean => condition.values.includes(value))) {
    return filter.default;
  }
  return undefined;
}
export function dimensionSelectionIssue(
  filter: DimensionFilterDeclaration,
  values: readonly string[],
): string | undefined {
  // Legacy initialParam arrays may seed tabs with several applied values; the next tab click is single.
  // An explicit selection contract always takes precedence over this compatibility case.
  const single =
    filter.selection?.mode === 'single' || (filter.display === 'tabs' && !filter.initialParam);
  if (single && values.length > 1) {
    return '单选筛选器至多选择一个值';
  }
  if (filter.selection?.required && values.length === 0) {
    return '必选筛选器必须至少选择一个值';
  }
  const options = filter.options;
  if (
    options &&
    values.some(
      (value): boolean =>
        !options.some((option): boolean => option.value === value && !option.disabled),
    )
  ) {
    return '筛选值不在可用封闭枚举中';
  }
  if (filter.selection && new Set(values).size !== values.length) {
    return '筛选值不能重复';
  }
  return undefined;
}
type ErrorReporter = (path: string, message: string) => void;

function validateMergedFilterDependencies(
  filter: FilterDeclaration,
  byId: ReadonlyMap<string, FilterDeclaration>,
  path: string,
  cyclic: (id: string) => boolean,
  error: ErrorReporter,
): void {
  const dependencies = filterDependencies(filter);
  if (new Set(dependencies).size !== dependencies.length) {
    error(path, '依赖不可在新旧字段中重复');
  }
  for (const id of dependencies) {
    if (!byId.has(id) || id === filter.id) {
      error(path, '筛选依赖必须引用另一个已声明筛选器');
    }
  }
  if (cyclic(filter.id)) {
    error(path, '合并筛选依赖存在循环');
  }
}

function hasDynamicOrHierarchyConfig(filter: DimensionFilterDeclaration): boolean {
  if (filter.dependsOn || filter.candidateContext) {
    return true;
  }
  return Boolean(filter.hierarchy || filter.treeSelection);
}

function validateDimensionOptionsAndDefaults(
  filter: DimensionFilterDeclaration,
  path: string,
  error: ErrorReporter,
): void {
  if (filter.options) {
    if (hasDynamicOrHierarchyConfig(filter)) {
      error(`${path}/options`, '封闭枚举不能同时声明动态候选或层级');
    }
    if (
      new Set(filter.options.map((option): string => option.value)).size !== filter.options.length
    ) {
      error(`${path}/options`, '封闭枚举值必须唯一');
    }
  }
  if (
    filter.selection?.allBehavior === 'unrestricted' &&
    (!filter.options || filter.selection.mode !== 'multiple')
  ) {
    error(`${path}/selection/allBehavior`, '全选不限只支持显式封闭多选枚举');
  }
  if (filter.default) {
    const issue = dimensionSelectionIssue(filter, filter.default);
    if (issue) {
      error(`${path}/default`, issue);
    }
  }
}

function validateDimensionExtension(
  filter: DimensionFilterDeclaration,
  byId: ReadonlyMap<string, FilterDeclaration>,
  path: string,
  error: ErrorReporter,
): void {
  const allowedContextTypes = ['dimension', 'timePoint', 'timeRange', 'boolean'];
  if (
    filter.candidateContext?.filterIds.some(
      (id): boolean => !allowedContextTypes.includes(byId.get(id)?.type ?? ''),
    )
  ) {
    error(`${path}/candidateContext`, '候选依赖只支持维度、已应用期间及布尔筛选');
  }
  if (filter.selection?.mode === 'multiple' && filter.display === 'tabs') {
    error(`${path}/selection`, 'tabs不能声明多选');
  }
  if (filter.treeSelection === 'level' && (filter.display !== 'tree' || !filter.hierarchy)) {
    error(`${path}/treeSelection`, '结构树必须声明tree与hierarchy');
  }
  if (filter.treeSelection && filter.display !== 'tree') {
    error(`${path}/treeSelection`, '树选择规则仅用于tree展示');
  }
  validateDimensionOptionsAndDefaults(filter, path, error);
}

export function filterExtensionErrors(filters: readonly FilterDeclaration[]): TypedError[] {
  const errors: TypedError[] = [];
  const byId = new Map(filters.map((filter): [string, FilterDeclaration] => [filter.id, filter]));
  const error: ErrorReporter = (path: string, message: string): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message });
  type DependencyTrigger =
    | false
    | FilterDeclaration['clearOnChangeOf']
    | DimensionFilterDeclaration['candidateContext'];
  const mergedGraph = filters.some(
    (filter): DependencyTrigger =>
      filter.clearOnChangeOf || (filter.type === 'dimension' && filter.candidateContext),
  );
  const visiting = new Set<string>();
  const cycles = new Map<string, boolean>();
  function cyclic(id: string): boolean {
    if (visiting.has(id)) {
      return true;
    }
    const previous = cycles.get(id);
    if (previous !== undefined) {
      return previous;
    }
    visiting.add(id);
    const filter = byId.get(id);
    const result = filter ? filterDependencies(filter).some(cyclic) : false;
    visiting.delete(id);
    cycles.set(id, result);
    return result;
  }
  for (const [i, filter] of filters.entries()) {
    const path = `/filters/${i}`;
    if (mergedGraph) {
      validateMergedFilterDependencies(filter, byId, path, cyclic, error);
    }
    if (filter.type === 'dimension') {
      validateDimensionExtension(filter, byId, path, error);
    }
  }
  return errors;
}

export function relatedFilterIds(
  filter: FilterDeclaration,
  byId: ReadonlyMap<string, FilterDeclaration>,
): Set<string> {
  const ids = new Set<string>();
  let level = filterDependencies(filter);
  while (level.length > 0) {
    level = level.flatMap((id): string[] => {
      if (ids.has(id)) {
        return [];
      }
      ids.add(id);
      const parent = byId.get(id);
      return parent === undefined ? [] : filterDependencies(parent);
    });
  }
  return ids;
}

/** New candidate/clear relationships cannot cross a detail view's private input boundary. */
export function filterScopeErrors(page: import('../page').Page): TypedError[] {
  const owner = new Map<string, string>();
  for (const view of page.detailViews ?? []) {
    for (const id of view.filters ?? []) {
      owner.set(id, view.id);
    }
  }
  const filters = page.filters ?? [];
  const byId = new Map(filters.map((filter): [string, FilterDeclaration] => [filter.id, filter]));
  const errors: TypedError[] = [];
  for (const [i, filter] of filters.entries()) {
    if (!filter.clearOnChangeOf && !(filter.type === 'dimension' && filter.candidateContext)) {
      continue;
    }
    for (const id of relatedFilterIds(filter, byId)) {
      if (owner.get(id) !== owner.get(filter.id)) {
        errors.push({
          type: 'SCHEMA_ERROR',
          path: `/filters/${i}`,
          message: '公共筛选与详情私有筛选不能建立跨作用域依赖',
        });
      }
    }
  }
  return errors;
}
