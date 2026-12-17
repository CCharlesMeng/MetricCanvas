import type { Page } from '@metriccanvas/page';
import {
  dimensionSelectionIssue,
  ownEntry,
  projectFieldSelections,
  validateCalendarTimeRange,
  validateTimePointValue,
  type DataSource,
  type NavigationBinding,
  type OpenDetailAction,
  type Row,
} from '@metriccanvas/page/internal';
import type { FilterValues, FilterValue } from './filter-state';
import type { PageParamValues } from './page-params';

/** A query view is a scoped input to the existing orchestrator, never a nested page renderer. */
export function detailViewInput(
  page: Page,
  action: OpenDetailAction,
  row: Row,
  filters: FilterValues,
  params: PageParamValues,
): { page: Page; filters: FilterValues } {
  if (!('view' in action.openDetail)) {
    throw new Error('详情未引用视图');
  }
  const detail = action.openDetail;
  const view = page.detailViews?.find((candidate): boolean => candidate.id === detail.view);
  if (!view) {
    throw new Error('详情视图不存在');
  }
  const scoped = scopedFilterValues(page, view.filters ?? [], detail.bindings ?? {}, row, {
    filters,
    params,
  });
  const dataSources = Object.fromEntries(
    Object.entries(page.dataSources).map(([id, source]): [string, DataSource] => [
      id,
      view.mode === 'query' && source.source.type === 'query'
        ? { ...source, source: { ...source.source, initial: undefined } }
        : source,
    ]),
  );
  return {
    page: projectFieldSelections(
      {
        ...page,
        dataSources,
        detailViews: undefined,
        sectionGroups: undefined,
        defaultSectionGroup: undefined,
        sectionGroupParam: undefined,
        sectionAnchors: undefined,
        sections: [{ id: view.id, components: view.components }],
      },
      scoped,
    ),
    filters: scoped,
  };
}

type ScopedFilterDeclaration = NonNullable<Page['filters']>[number];

/** Shared, fail-closed inputs for controlled row scopes. Never writes global state. */
export function scopedFilterValues(
  page: Page,
  ids: readonly string[],
  bindings: Record<string, NavigationBinding>,
  row: Row,
  { filters, params }: { filters: FilterValues; params: PageParamValues },
): FilterValues {
  const scoped = new Map(filters);
  for (const id of ids) {
    const declaration = page.filters?.find((filter): boolean => filter.id === id);
    const binding = ownEntry(bindings, id);
    if (!binding || !declaration) {
      throw new Error('详情参数不完整');
    }
    const raw = readBoundInput(binding, declaration.type, row, filters, params);
    scoped.set(id, coerceScopedFilterValue(declaration, raw));
  }
  return scoped;
}

function readBoundInput(
  binding: NavigationBinding,
  targetType: ScopedFilterDeclaration['type'],
  row: Row,
  filters: FilterValues,
  params: PageParamValues,
): unknown {
  if (binding.source === 'row') {
    return ownEntry(row, binding.field);
  }
  if (binding.source === 'param') {
    return readParamBoundInput(params.get(binding.id), targetType);
  }
  return readFilterBoundInput(filters.get(binding.id), binding.part);
}

function isStartEndRange(value: unknown): value is { start: unknown; end: unknown } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return 'start' in value && 'end' in value;
}

function readParamBoundInput(value: unknown, targetType: ScopedFilterDeclaration['type']): unknown {
  if (isStartEndRange(value)) {
    return targetType === 'timePoint' && value.start === value.end
      ? value.start
      : { from: value.start, to: value.end };
  }
  return value;
}

function readFilterBoundInput(
  source?: FilterValue,
  part?: NonNullable<Extract<NavigationBinding, { source: 'filter' }>['part']>,
): unknown {
  if (source?.type === 'timeRange' && !part) {
    return source;
  }
  if (part === 'from' || part === 'to') {
    return source != null && 'from' in source ? source[part] : undefined;
  }
  if (source?.type === 'dimension') {
    return part === 'level' ? source.level : source.values;
  }
  return source != null && 'value' in source ? source.value : undefined;
}

function coerceScopedFilterValue(
  declaration: ScopedFilterDeclaration,
  value: unknown,
): FilterValue {
  if (declaration.type === 'dimension') {
    return coerceDimensionFilterValue(declaration, value);
  }
  if (declaration.type === 'timePoint') {
    return coerceTimePointFilterValue(declaration, value);
  }
  if (declaration.type === 'timeRange') {
    return coerceTimeRangeFilterValue(value);
  }
  throw new Error('详情参数类型不支持');
}

function isValidDimensionScalar(item: unknown): item is string | number {
  return (
    (typeof item === 'string' && item.length > 0) ||
    (typeof item === 'number' && Number.isFinite(item))
  );
}

function coerceDimensionFilterValue(
  declaration: Extract<ScopedFilterDeclaration, { type: 'dimension' }>,
  value: unknown,
): FilterValue {
  const values: readonly unknown[] = Array.isArray(value) ? value : [value];
  if (!values.length || values.some((item): boolean => !isValidDimensionScalar(item))) {
    throw new Error('详情维度参数缺失');
  }
  const normalized = values.map(String);
  if (dimensionSelectionIssue(declaration, normalized)) {
    throw new Error('详情维度参数不符合选择规则');
  }
  return { type: 'dimension', dimension: declaration.dimension, values: normalized };
}

function coerceTimePointFilterValue(
  declaration: Extract<ScopedFilterDeclaration, { type: 'timePoint' }>,
  value: unknown,
): FilterValue {
  if (typeof value !== 'string' || validateTimePointValue(value, declaration.granularity)) {
    throw new Error('详情日期参数无效');
  }
  return { type: 'timePoint', granularity: declaration.granularity, value };
}

function isStringTimeRange(value: unknown): value is { from: string; to: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const range = value as { from?: unknown; to?: unknown };
  return typeof range.from === 'string' && typeof range.to === 'string';
}

function coerceTimeRangeFilterValue(value: unknown): FilterValue {
  if (
    !isStringTimeRange(value) ||
    validateCalendarTimeRange({ from: value.from, to: value.to }).length > 0
  ) {
    throw new Error('详情时间范围无效');
  }
  return { type: 'timeRange', from: value.from, to: value.to };
}
