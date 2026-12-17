import {
  queryLeaves,
  querySelection,
  selectQuery,
  type QuerySelectorValue,
} from '../query/query-selection';
import { bindingConditionFilterIds } from '../query/query-binding-when';
import { engineUiMessages } from '../i18n/builtin-glossary';
import type { FilterDeclaration, NumberRangeFilterDeclaration, NumberRangeValue } from './filter';
import type { DqeFilterBinding, DqeQueryDefinition } from '../query/query-primitives';

function isInvalidBound(declaration: NumberRangeFilterDeclaration, value?: number): boolean {
  if (value === undefined) {
    return false;
  }
  if (!Number.isFinite(value)) {
    return true;
  }
  if (declaration.units && value < 0) {
    return true;
  }
  const { min, max } = declaration.constraints ?? {};
  return (min !== undefined && value < min) || (max !== undefined && value > max);
}

function hasInvalidOrder(
  declaration: NumberRangeFilterDeclaration,
  range: NumberRangeValue,
): boolean {
  if (range.from === undefined || range.to === undefined) {
    return false;
  }
  const bounds =
    declaration.constraints?.bounds ??
    (declaration.units || declaration.presets ? 'strict' : 'inclusive');
  return bounds === 'strict' ? range.from >= range.to : range.from > range.to;
}

export function numberRangeIssue(
  declaration: NumberRangeFilterDeclaration,
  range: NumberRangeValue,
): string | undefined {
  if ([range.from, range.to].some((value): boolean => isInvalidBound(declaration, value))) {
    return '数值范围不符合有限数字或声明上下限';
  }
  if (hasInvalidOrder(declaration, range)) {
    return '数值范围端点顺序不合法';
  }
  return undefined;
}
export function rangeInBaseUnits(
  declaration: NumberRangeFilterDeclaration,
  range: NumberRangeValue,
  scale: number,
): NumberRangeValue {
  const result = {
    ...(range.from === undefined ? {} : { from: range.from * scale }),
    ...(range.to === undefined ? {} : { to: range.to * scale }),
  };
  if (!Number.isSafeInteger(scale) || scale <= 0 || numberRangeIssue(declaration, result)) {
    throw new Error('金额范围换算或约束不合法');
  }
  return result;
}
function isSingleRequiredEnumDimension(
  filter?: FilterDeclaration,
): filter is Extract<FilterDeclaration, { type: 'dimension' }> {
  if (filter?.type !== 'dimension') {
    return false;
  }
  return Boolean(filter.selection?.mode === 'single' && filter.selection.required && filter.options);
}

export function enumSelector(
  filters: readonly FilterDeclaration[],
  id: string,
): Extract<FilterDeclaration, { type: 'dimension' }> | undefined {
  const filter = filters.find((item): boolean => item.id === id);
  return isSingleRequiredEnumDimension(filter) ? filter : undefined;
}
export function exhaustiveCases(
  filters: readonly FilterDeclaration[],
  id: string,
  cases: Record<string, unknown>,
): boolean {
  const selector = enumSelector(filters, id);
  if (!selector?.options) {
    return false;
  }
  const options = selector.options.filter((item): boolean => !item.disabled).map((item): string => item.value);
  return (
    options.length > 0 &&
    options.length === Object.keys(cases).length &&
    options.every((value): boolean => Object.hasOwn(cases, value))
  );
}
function isSingleCaseKey(
  cases: Record<string, unknown>,
  selected: unknown,
): selected is [string] {
  if (!Array.isArray(selected) || selected.length !== 1) {
    return false;
  }
  return typeof selected[0] === 'string' && Object.hasOwn(cases, selected[0]);
}

export function selectedCase<T>(cases: Record<string, T>, selected: unknown): T {
  if (!isSingleCaseKey(cases, selected)) {
    throw Object.assign(new Error('字段或单位选择未通过封闭枚举校验'), {
      code: 'DQE_QUERY_REJECTED',
    });
  }
  return cases[selected[0]];
}
/** Includes selectors consumed indirectly by metricByFilter. */
export function queryFilterIds(
  query: Pick<DqeQueryDefinition, 'filterBindings' | 'timeModes' | 'queryModes'>,
  values?: ReadonlyMap<string, QuerySelectorValue>,
): string[] {
  const selection = querySelection(query);
  const definition = { language: 'dqe' as const, ...query };
  const leaves =
    selection && values ? appliedQueryLeaves(definition, values) : queryLeaves(definition);
  const bindings = leaves.flatMap((leaf): [string, DqeFilterBinding][] => Object.entries(leaf.filterBindings ?? {}));
  return [
    ...new Set([
      ...(selection ? [selection.filterId] : []),
      ...bindings.flatMap(([id, binding]): string[] => [
        ...(binding.target === 'numberRange' && binding.metricByFilter
          ? [id, binding.metricByFilter.filterId]
          : [id]),
        ...bindingConditionFilterIds(binding),
      ]),
    ]),
  ];
}
/** Invalid selectors still participate in validation, without guessing a branch's inputs. */
function appliedQueryLeaves(
  query: DqeQueryDefinition,
  values: ReadonlyMap<string, QuerySelectorValue>,
): ReturnType<typeof queryLeaves> {
  try {
    return [selectQuery(query, values)];
  } catch {
    return [];
  }
}

export function rangeContextIssue(
  declaration: NumberRangeFilterDeclaration,
  values: ReadonlyMap<string, { type: string; values?: readonly string[] }>,
): string | undefined {
  if (!declaration.units) {
    return undefined;
  }
  try {
    selectedCase(declaration.units.cases, values.get(declaration.units.filterId)?.values);
  } catch {
    return '金额单位的币种选择未就绪';
  }
  return undefined;
}
export function appliedAmountRange(
  declaration: NumberRangeFilterDeclaration,
  range: NumberRangeValue,
  values: ReadonlyMap<string, { type: string; values?: readonly string[] }>,
  locale?: string,
): string {
  const unit = declaration.units
    ? selectedCase(declaration.units.cases, values.get(declaration.units.filterId)?.values)
    : undefined;
  const ui = engineUiMessages(locale);
  const from = range.from === undefined ? undefined : range.from / (unit?.scale ?? 1);
  const to = range.to === undefined ? undefined : range.to / (unit?.scale ?? 1);
  if (from === undefined && to === undefined) {
    return ui.all;
  }
  const lower = from === undefined ? ui.unlimited : from;
  return `${lower}${ui.rangeDash}${to === undefined ? ui.unlimited : to}${unit?.label ?? ''}`;
}
