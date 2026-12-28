import type { TimeMode } from '../filters/filter-types';
import { isFinalizationDefault } from '../period/finalization-default';
import { headerDeclarations } from '../ioc/header-binding';
import type { IocHeaderDeclaration } from '../schema/ioc-header';
import { queryBudgetErrors, timeQueryErrors } from './query-selection-validation';
import { validateCalendarTimeRange } from '../filters/filter';
import { initialModeRange } from '../period/time-mode';
import type { Page } from '../page';
import type { TypedError } from '../errors';
type TimeFilterFailFn = (path: string, message: string) => void;
type TimeFilter = Extract<
  import('../filters/filter').FilterDeclaration,
  { type: 'timeRange' | 'timePoint' }
>;
type TimeRangeFilter = Extract<
  import('../filters/filter').FilterDeclaration,
  { type: 'timeRange' }
>;

function validateModesDisplay(filter: TimeRangeFilter, path: string, fail: TimeFilterFailFn): void {
  const invalidShape =
    !filter.required ||
    !filter.modes?.length ||
    !filter.defaultMode ||
    !filter.modes.some((item): boolean => item.id === filter.defaultMode) ||
    Boolean(filter.initialParam) ||
    Boolean(filter.initialMode) ||
    filter.default !== undefined ||
    Boolean(filter.precision);
  if (invalidShape) {
    fail(path, '模式范围必须声明required/modes/defaultMode，并与普通精度/默认/参数初始化互斥');
  }
  if (new Set(filter.modes?.map((item): TimeMode => item.id)).size !== filter.modes?.length) {
    fail(path, '时间模式必须唯一');
  }
  for (const mode of filter.modes ?? []) {
    try {
      initialModeRange(filter, mode.id, new Date(2026, 9, 19));
    } catch {
      fail(path, '时间模式默认范围不合法');
    }
  }
}

function timeModeExtensionErrors(
  filter: TimeRangeFilter,
  path: string,
  fail: TimeFilterFailFn,
): void {
  if (filter.display === 'modes') {
    validateModesDisplay(filter, path, fail);
  }
  if (filter.display !== 'modes' && (filter.modes || filter.defaultMode)) {
    fail(path, 'modes/defaultMode仅用于display:modes');
  }
  if (filter.display === 'period' && filter.presets) {
    fail(path, '自然期间选择与范围快捷预设互斥');
  }
  if (
    new Set(filter.presets?.map((item): string => item.id)).size !== (filter.presets?.length ?? 0)
  ) {
    fail(path, '时间预设id必须唯一');
  }
  for (const preset of filter.presets ?? []) {
    if (
      preset.range.anchor &&
      validateCalendarTimeRange({ from: preset.range.anchor, to: preset.range.anchor }, 'date')
        .length > 0
    ) {
      fail(path, '预设锚点须为合法日期');
    }
  }
}

function boundaryPrecision(filter: TimeFilter, value: string): 'month' | 'date' | 'datetime' {
  if (filter.type === 'timePoint') {
    return filter.granularity;
  }
  if (filter.precision === 'datetime' && value.includes('T')) {
    return 'datetime';
  }
  return /^\d{4}-\d\d$/.test(value) ? 'month' : 'date';
}

function blockedRangePrecision(
  filter: TimeFilter,
  range: { from: string; to: string },
): 'month' | 'date' | 'datetime' {
  if (filter.type === 'timeRange' && filter.precision === 'datetime' && range.from.includes('T')) {
    return 'datetime';
  }
  return range.from.length === 7 ? 'month' : 'date';
}

function timeBoundaryExtensionErrors(
  filter: TimeFilter,
  path: string,
  fail: TimeFilterFailFn,
): void {
  for (const key of ['min', 'max'] as const) {
    const value = filter[key];
    if (key === 'min' && filter.type === 'timePoint') {
      continue;
    }
    if (
      value &&
      validateCalendarTimeRange({ from: value, to: value }, boundaryPrecision(filter, value))
        .length > 0
    ) {
      fail(`${path}/${key}`, '静态日期边界须为合法日历值');
    }
  }
  for (const range of filter.blockedRanges ?? []) {
    if (validateCalendarTimeRange(range, blockedRangePrecision(filter, range)).length > 0) {
      fail(path, '禁选范围不合法');
    }
  }
  if (filter.min && filter.max && filter.min > filter.max) {
    fail(path, '日期上下限顺序不合法');
  }
}

function hasInvalidCandidateWindowShape(filter: NonNullable<Page['filters']>[number]): boolean {
  if (filter.type !== 'dimension' || !filter.candidateWindow) {
    return false;
  }
  return Boolean(filter.options) || Boolean(filter.hierarchy);
}

export function timeExtensionErrors(page: Page): TypedError[] {
  const errors: TypedError[] = queryBudgetErrors(page);
  const fail: TimeFilterFailFn = (path: string, message: string): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message });
  for (const [i, filter] of (page.filters ?? []).entries()) {
    const path = `/filters/${i}`;
    if (hasInvalidCandidateWindowShape(filter)) {
      fail(path, '月份窗口仅用于动态平面年月维度');
    }
    if (filter.type !== 'timeRange' && filter.type !== 'timePoint') {
      continue;
    }
    finalizationDeclarationErrors(filter, page.layout, path, fail);
    if (filter.availability?.initial && (filter.default !== undefined || filter.initialParam)) {
      fail(path, 'availability.initial与default/initialParam互斥');
    }
    if (filter.type === 'timeRange') {
      timeModeExtensionErrors(filter, path, fail);
    }
    timeBoundaryExtensionErrors(filter, path, fail);
  }
  errors.push(...timeQueryErrors(page));
  errors.push(...headerFactErrors(page));

  return errors;
}

function headerFactErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  for (const { props, path } of headerDeclarations(page)) {
    for (const fact of (props as IocHeaderDeclaration).identity?.facts ?? []) {
      if (typeof fact.value !== 'object' || !('fact' in fact.value)) {
        continue;
      }
      const expected =
        fact.kind === 'latestDataPeriod' ? ['latest', 'latestComplete'] : [fact.kind];
      if (!expected.includes(fact.value.part)) {
        errors.push({
          type: 'SCHEMA_ERROR',
          path: `${path}/identity/facts`,
          message: '期间事实part与kind不匹配',
        });
      }
    }
  }
  return errors;
}

function finalizationDeclarationErrors(
  filter: Extract<
    import('../filters/filter').FilterDeclaration,
    { type: 'timeRange' | 'timePoint' }
  >,
  layout: Page['layout'],
  path: string,
  fail: (path: string, message: string) => void,
): void {
  if (!isFinalizationDefault(filter.default)) {
    return;
  }
  if (Array.isArray(filter.default.finalizationName) && layout !== 'dashboard') {
    fail(`${path}/default/finalizationName`, '多个定稿名称仅用于 Dashboard 自然期间筛选');
  }
  if (filter.initialParam) {
    fail(`${path}/default`, '定稿默认值与initialParam互斥');
  }
  if (
    filter.type === 'timeRange' &&
    (filter.display === 'modes' || filter.precision === 'datetime')
  ) {
    fail(`${path}/default`, '定稿默认值仅支持自然期间及日/月范围');
  }
  if (filter.type === 'timeRange' && filter.display !== 'period' && 'mode' in filter.default) {
    fail(`${path}/default/mode`, '期间模式只用于display:period');
  }
}
