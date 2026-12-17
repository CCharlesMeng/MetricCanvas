import {
  isNavigationHref,
  filterURLKeys,
  readLevelURLSelection,
  type FilterDeclaration,
  type NavigationTarget,
  type Row,
} from '@metriccanvas/page/internal';
import { navigationInputIssue, type NavigationInputContract } from './navigation-inputs';
import type { FilterValue, FilterValues } from './filter-state';
import { serializePageParam, type PageParamValues } from './page-params';

type NavigationQueryBinding = NonNullable<NavigationTarget['query']>[string];

interface NavigationBindingContext {
  filters: FilterValues;
  params: PageParamValues;
  row: Row;
}

/** 判断页面参数值是否为起止区间对象（用于范围参数序列化）。 */
export function isRangeParamValue(value: unknown): value is { start: string; end: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (!('start' in value) || !('end' in value)) {
    return false;
  }
  return typeof value.start === 'string' && typeof value.end === 'string';
}

/** 判断筛选值是否为具备 from/to 边界的区间筛选类型。 */
export function isRangeFilterValue(
  value: FilterValue,
): value is Extract<FilterValue, { type: 'timeRange' | 'numberRange' }> {
  return value.type === 'timeRange' || value.type === 'numberRange';
}

function splitNavigationHref(href: string): {
  path: string;
  query: URLSearchParams;
  hash: string;
} {
  const hashIndex = href.indexOf('#');
  const hash = hashIndex < 0 ? '' : href.slice(hashIndex);
  const address = hashIndex < 0 ? href : href.slice(0, hashIndex);
  const queryIndex = address.indexOf('?');
  const path = queryIndex < 0 ? address : address.slice(0, queryIndex);
  const query = new URLSearchParams(queryIndex < 0 ? '' : address.slice(queryIndex + 1));
  return { path, query, hash };
}

function resolveBindingValue(
  binding: NavigationQueryBinding,
  context: NavigationBindingContext,
): unknown {
  if (binding.source === 'row') {
    return context.row[binding.field];
  }
  if (binding.source === 'param') {
    return context.params.get(binding.id);
  }
  return filterPart(context.filters.get(binding.id), binding.part ?? 'value');
}

function applyQueryBinding(
  query: URLSearchParams,
  key: string,
  binding: NavigationQueryBinding,
  context: NavigationBindingContext,
  validateTargetInputs?: boolean,
): void {
  const value = resolveBindingValue(binding, context);
  if (binding.source === 'param' && isRangeParamValue(value)) {
    query.set(key, serializePageParam({ start: value.start, end: value.end }));
    return;
  }
  const values = (Array.isArray(value) ? value : [value]).filter(isQueryValue);
  if (!values.length) {
    if (validateTargetInputs) {
      query.delete(key);
    }
    return;
  }
  query.delete(key);
  for (const item of values) {
    query.append(key, String(item));
  }
}

/** 只按显式绑定构造普通 URL；相对路径留给承载文档解析。 */
export function navigationHref(
  target: NavigationTarget,
  filters: FilterValues,
  params: PageParamValues,
  row: Row = {},
): string {
  if (!isNavigationHref(target.href)) {
    throw new Error('导航只允许 HTTP(S) 或相对 URL');
  }
  const { path, query, hash } = splitNavigationHref(target.href);
  const context: NavigationBindingContext = { filters, params, row };
  for (const [key, binding] of Object.entries(target.query ?? {})) {
    applyQueryBinding(query, key, binding, context, target.validateTargetInputs);
  }
  const search = query.toString();
  return `${path}${search ? `?${search}` : ''}${hash}`;
}

function isQueryValue(value: unknown): value is string | number | boolean {
  return (
    (typeof value === 'string' && value !== '') ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function formatTimeRangeSelection(
  selection: Extract<FilterValue, { type: 'timeRange' }>['selection'],
): string | undefined {
  if (!selection) {
    return undefined;
  }
  return selection.mode === 'last12Months'
    ? 'last12Months'
    : `${selection.mode}:${selection.value}`;
}

function filterDefaultPart(value: FilterValue): unknown {
  switch (value.type) {
    case 'dimension':
      return value.values;
    case 'timeRange':
      return formatTimeRangeSelection(value.selection);
    case 'search':
      return value.query;
    case 'timePoint':
    case 'boolean':
      return value.value;
    default:
      return undefined;
  }
}

export function filterPart(value?: FilterValue, part = 'value'): unknown {
  if (!value) {
    return undefined;
  }
  if (part === 'from' || part === 'to') {
    return isRangeFilterValue(value) ? value[part] : undefined;
  }
  if (part === 'mode') {
    return value.type === 'timeRange' ? value.mode : undefined;
  }
  if (part === 'level') {
    return value.type === 'dimension' ? value.level : undefined;
  }
  return filterDefaultPart(value);
}

export type NavigationResolution =
  | { ok: true; href: string }
  | {
      ok: false;
      code: 'NAVIGATION_INPUT_INVALID' | 'NAVIGATION_INPUT_UNAVAILABLE';
      message: string;
    };

export function resolveNavigationTarget(
  target: NavigationTarget,
  filters: FilterValues,
  params: PageParamValues,
  row: Row = {},
  contract?: NavigationInputContract,
  now = new Date(),
): NavigationResolution {
  try {
    const href = navigationHref(target, filters, params, row);
    if (!target.validateTargetInputs) {
      return { ok: true, href };
    }
    if (!contract) {
      return {
        ok: false,
        code: 'NAVIGATION_INPUT_UNAVAILABLE',
        message: '目标输入契约尚未就绪或不可用',
      };
    }
    const supplied = new URL(href, 'https://metriccanvas.invalid/').searchParams;
    const mappingIssue =
      explicitMappingIssue(target, filters, contract, supplied) ??
      timeMappingIssue(target, filters, contract);
    if (mappingIssue) {
      return { ok: false, code: 'NAVIGATION_INPUT_INVALID', message: mappingIssue };
    }
    const issue = navigationInputIssue(href, contract, now);
    return issue
      ? { ok: false, code: 'NAVIGATION_INPUT_INVALID', message: issue }
      : { ok: true, href };
  } catch {
    return { ok: false, code: 'NAVIGATION_INPUT_INVALID', message: '跨页传值不符合导航声明' };
  }
}

function explicitMappingIssue(
  target: NavigationTarget,
  filters: FilterValues,
  contract: NavigationInputContract,
  supplied: URLSearchParams,
): string | undefined {
  for (const [key, binding] of Object.entries(target.query ?? {})) {
    const parameter = contract.params.find((p): boolean => p.id === key);
    const filter = contract.filters.find((f): boolean =>
      Object.values(filterURLKeys(f, contract.iocRegion)).includes(key),
    );
    if (!parameter && !filter) {
      return `目标未声明URL输入：${key}`;
    }
    const source = binding.source === 'filter' ? filters.get(binding.id) : undefined;
    const levelIssue = mappedLevelIssue({
      key,
      filter,
      source,
      supplied,
      iocRegion: contract.iocRegion,
    });
    if (levelIssue) {
      return levelIssue;
    }
    const required = parameter ? parameter.required !== false : requiredFilter(filter);
    if (required && !supplied.has(key)) {
      return `显式映射缺少必需值：${key}`;
    }
  }
  return undefined;
}

function requiredFilter(filter?: FilterDeclaration): boolean | undefined {
  if (filter?.type === 'dimension') {
    return filter.selection?.required;
  }
  if (filter?.type === 'timeRange' || filter?.type === 'timePoint') {
    return filter.required;
  }
  return false;
}

function isHierarchicalDimensionFilter(
  filter?: FilterDeclaration,
): filter is Extract<FilterDeclaration, { type: 'dimension' }> & {
  hierarchy: NonNullable<Extract<FilterDeclaration, { type: 'dimension' }>['hierarchy']>;
} {
  return filter?.type === 'dimension' && Boolean(filter.hierarchy);
}

interface MappedLevelIssueInput {
  key: string;
  filter?: FilterDeclaration;
  source?: FilterValue;
  supplied: URLSearchParams;
  iocRegion?: boolean;
}

function mappedLevelIssue({
  key,
  filter,
  source,
  supplied,
  iocRegion = false,
}: MappedLevelIssueInput): string | undefined {
  if (!isHierarchicalDimensionFilter(filter)) {
    return undefined;
  }
  if (source?.type !== 'dimension' || !source.level) {
    return undefined;
  }
  const keys = filterURLKeys(filter, iocRegion);
  const selected = readLevelURLSelection(keys, supplied);
  if (selected ? key !== selected.key : key !== keys.value) {
    return undefined;
  }
  const level =
    selected?.level ?? supplied.get(keys.level) ?? filter.defaultLevel ?? filter.hierarchy[0]?.id;
  if (level !== source.level) {
    return '来源和目标筛选层级不匹配，请显式传递合法层级';
  }
  return undefined;
}

function timeMappingIssue(
  target: NavigationTarget,
  filters: FilterValues,
  contract: NavigationInputContract,
): string | undefined {
  for (const [key, binding] of Object.entries(target.query ?? {})) {
    if (binding.source !== 'filter') {
      continue;
    }
    const value = filters.get(binding.id);
    if (value?.type !== 'timeRange' || value.from === value.to) {
      continue;
    }
    const point = contract.filters.some(
      (filter): boolean =>
        filter.type === 'timePoint' &&
        Object.values(filterURLKeys(filter, contract.iocRegion)).includes(key),
    );
    const parameter = contract.params.some(
      (param): boolean => param.id === key && param.type === 'time',
    );
    if (point || parameter) {
      return '时间区间不能隐式截成详情单月或单日';
    }
  }
  return undefined;
}
