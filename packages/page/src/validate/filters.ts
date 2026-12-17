import { walkPageComponents } from '../components/component-walk';
import type { TypedError } from '../errors';
import {
  isRelativeTimeExpression,
  isTimeRangeValue,
  validateCalendarTimeRange,
  validateTimePointValue,
  type FilterDeclaration,
} from '../filters/filter';
import type { Page } from '../page';
import type { TemporalEvaluation } from '../period/temporal-evaluation';
import { schemaError } from './helpers';

export function filterDeclarationErrors(
  filter: FilterDeclaration,
  _index: number,
  path: string,
  evaluation?: TemporalEvaluation,
): TypedError[] {
  const errors: TypedError[] = [];
  switch (filter.type) {
    case 'timeRange':
      checkTimeRangeFilter(filter, path, errors);
      break;
    case 'timePoint':
      checkTimePointFilter(filter, path, errors, evaluation);
      break;
    case 'numberRange':
      checkNumberRangeFilter(filter, path, errors);
      break;
    case 'dimension':
      checkDimensionFilter(filter, path, errors);
      break;
    default:
      break;
  }
  return errors;
}

function checkTimeRangeFilter(
  filter: Extract<FilterDeclaration, { type: 'timeRange' }>,
  path: string,
  errors: TypedError[],
): void {
  if (filter.default === undefined || typeof filter.default === 'string') {
    return;
  }
  if (isTimeRangeValue(filter.default)) {
    for (const issue of validateCalendarTimeRange(filter.default, filter.precision ?? 'date')) {
      errors.push(
        schemaError(
          `${path}/default${issue.field === null ? '' : `/${issue.field}`}`,
          issue.message,
        ),
      );
    }
    return;
  }
  if (isRelativeTimeExpression(filter.default) && filter.default.anchor) {
    const issue = validateTimePointValue(filter.default.anchor, 'date');
    if (issue) {
      errors.push(schemaError(`${path}/default/anchor`, issue));
    }
  }
}

function checkTimePointFilter(
  filter: Extract<FilterDeclaration, { type: 'timePoint' }>,
  path: string,
  errors: TypedError[],
  evaluation?: TemporalEvaluation,
): void {
  if (filter.min !== undefined) {
    const issue = validateTimePointValue(filter.min, filter.granularity);
    if (issue) {
      errors.push(schemaError(`${path}/min`, issue));
    }
  }
  if (typeof filter.default === 'string') {
    const issue = validateTimePointValue(
      filter.default,
      filter.granularity,
      filter.min,
      filter.disableFuture,
      undefined,
      evaluation,
    );
    if (issue) {
      errors.push(schemaError(`${path}/default`, issue));
    }
  }
}

function checkNumberRangeFilter(
  filter: Extract<FilterDeclaration, { type: 'numberRange' }>,
  path: string,
  errors: TypedError[],
): void {
  if (!filter.default) {
    return;
  }
  const { from, to } = filter.default;
  if (from === undefined && to === undefined) {
    errors.push(schemaError(`${path}/default`, '数值区间至少要有一端'));
    return;
  }
  if (from !== undefined && to !== undefined && from > to) {
    errors.push(schemaError(`${path}/default`, '数值区间 from 不得大于 to'));
  }
}

function checkDimensionFilter(
  filter: Extract<FilterDeclaration, { type: 'dimension' }>,
  path: string,
  errors: TypedError[],
): void {
  const hierarchy = filter.hierarchy ?? [];
  const levelIds = new Set<string>();
  hierarchy.forEach((level, levelIndex): void => {
    if (levelIds.has(level.id)) {
      errors.push(schemaError(`${path}/hierarchy/${levelIndex}/id`, `层级 id 重复:${level.id}`));
    }
    levelIds.add(level.id);
  });
  if (filter.defaultLevel) {
    if (hierarchy.length === 0) {
      errors.push(
        schemaError(`${path}/defaultLevel`, 'defaultLevel 只能用于声明了 hierarchy 的维度筛选器'),
      );
    }
    if (hierarchy.length > 0 && !levelIds.has(filter.defaultLevel)) {
      errors.push(
        schemaError(`${path}/defaultLevel`, `defaultLevel 引用了未知层级:${filter.defaultLevel}`),
      );
    }
  }
  if (filter.hierarchyPicker && hierarchy.length === 0) {
    errors.push(
      schemaError(
        `${path}/hierarchyPicker`,
        'hierarchyPicker 只能用于声明了 hierarchy 的维度筛选器',
      ),
    );
  }
}

export function filterDependsOnErrors(filters: FilterDeclaration[]): TypedError[] {
  const errors: TypedError[] = [];
  const byId = new Map(filters.map((filter): [string, FilterDeclaration] => [filter.id, filter]));
  filters.forEach((filter, index): void => {
    if (filter.type !== 'dimension' || !filter.dependsOn) {
      return;
    }
    const path = `/filters/${index}/dependsOn`;
    if (filter.dependsOn === filter.id) {
      errors.push(schemaError(path, '筛选器不能依赖自己'));
      return;
    }
    const upstream = byId.get(filter.dependsOn);
    if (!upstream) {
      errors.push(schemaError(path, `dependsOn 引用了未声明的筛选器:${filter.dependsOn}`));
      return;
    }
    if (upstream.type !== 'dimension') {
      errors.push(schemaError(path, `级联上游必须是 dimension 筛选器:${filter.dependsOn}`));
      return;
    }
    if (hasDependsOnCycle(filter.id, byId)) {
      errors.push(schemaError(path, `筛选器级联存在循环:${filter.id}`));
    }
  });
  return errors;
}

function hasDependsOnCycle(startId: string, byId: ReadonlyMap<string, FilterDeclaration>): boolean {
  const seen = new Set<string>();
  let current: string | undefined = startId;
  while (current) {
    if (seen.has(current)) {
      return true;
    }
    seen.add(current);
    const filter = byId.get(current);
    current = filter?.type === 'dimension' ? filter.dependsOn : undefined;
  }
  return false;
}

/** 隐藏层级切换器时，必须有地图承担下钻；否则用户没有任何切层入口。 */
export function hiddenHierarchyPickerErrors(page: Page): TypedError[] {
  const mapFilters = new Set<string>();
  walkPageComponents(page, (component): void => {
    if (component.type === 'mapChart' && component.props.hierarchyFilter) {
      mapFilters.add(component.props.hierarchyFilter);
    }
  });
  return (page.filters ?? []).flatMap((filter, index): TypedError[] =>
    filter.type === 'dimension' && filter.hierarchyPicker === 'hidden' && !mapFilters.has(filter.id)
      ? [
          schemaError(
            `/filters/${index}/hierarchyPicker`,
            `隐藏层级切换器要求同页地图通过 hierarchyFilter 承担下钻:${filter.id}`,
          ),
        ]
      : [],
  );
}
