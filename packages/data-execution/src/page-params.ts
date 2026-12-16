import { dimensionSelectionIssue } from '@metriccanvas/page/internal';
import { timeFilterBoundaryError, periodSelectionFromRange } from '@metriccanvas/page/internal';
import {
  validateTimePointValue,
  matchesParamDeclaration,
  materializePageParams,
} from '@metriccanvas/page/internal';
import type { PageParamValue } from '@metriccanvas/page/internal';
type PageParamValues = ReadonlyMap<string, PageParamValue>;

/** 运行态副本：参数只写入未受筛选控制的查询目标及筛选初值，模板不变。 */
export function initializePageParams(
  page: import('@metriccanvas/page').Page,
  values: PageParamValues,
): import('@metriccanvas/page').Page {
  // Resolve every accepted version at the same boundary, before initial rows or queries are exposed.
  const resolved = materializePageParams(page, values);
  return seedPageParamFilters(resolved, values);
}

type FilterDeclaration = NonNullable<import('@metriccanvas/page').Page['filters']>[number];

/** Seed an already materialized page without resolving its query bindings twice. */
export function seedPageParamFilters(
  page: import('@metriccanvas/page').Page,
  values: PageParamValues,
): import('@metriccanvas/page').Page {
  assertValidPageParams(page, values);
  const initialized = structuredClone(page);
  for (const declaration of initialized.filters ?? []) {
    seedFilterFromParam(declaration, values);
  }
  return initialized;
}

function assertValidPageParams(
  page: import('@metriccanvas/page').Page,
  values: PageParamValues,
): void {
  for (const declaration of page.params ?? []) {
    const value = values.get(declaration.id);
    if (
      (value === undefined && declaration.required !== false) ||
      (value !== undefined && !matchesParamDeclaration(value, declaration))
    ) {
      throw new Error(`参数取值缺失或类型错误:${declaration.id}`);
    }
  }
}

function seedFilterFromParam(declaration: FilterDeclaration, values: PageParamValues): void {
  if (!('initialParam' in declaration) || !declaration.initialParam) {
    return;
  }
  const value = values.get(declaration.initialParam);
  if (declaration.type === 'dimension') {
    seedDimensionFilterDefault(declaration, value);
  } else if (declaration.type === 'timeRange') {
    seedTimeRangeFilterDefault(declaration, value);
  } else if (declaration.type === 'timePoint') {
    seedTimePointFilterDefault(declaration, value);
  }
}

function seedDimensionFilterDefault(
  declaration: Extract<FilterDeclaration, { type: 'dimension' }>,
  value: PageParamValue | undefined,
): void {
  if (value === undefined) {
    declaration.default = [];
  } else {
    declaration.default = Array.isArray(value) ? [...value] : [String(value)];
  }
  if (dimensionSelectionIssue(declaration, declaration.default)) {
    throw new Error('筛选参数不符合已声明选择规则');
  }
}

function seedTimeRangeFilterDefault(
  declaration: Extract<FilterDeclaration, { type: 'timeRange' }>,
  value: PageParamValue | undefined,
): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return;
  }
  const range = { from: value.start, to: value.end };
  if (declaration.display !== 'period') {
    const boundaryError = timeFilterBoundaryError(declaration, { type: 'timeRange', ...range });
    if (boundaryError) {
      throw new Error(`筛选器 ${declaration.id}: ${boundaryError}`);
    }
    declaration.default = range;
    return;
  }
  const precision = declaration.precision === 'month' ? 'month' : 'date';
  const selection = periodSelectionFromRange(range, declaration.initialMode ?? 'month', precision);
  if (!selection) {
    throw new Error(`筛选器 ${declaration.id}: 参数不是完整自然期间`);
  }
  const error = timeFilterBoundaryError(declaration, { type: 'timeRange', ...range, selection });
  if (error) {
    throw new Error(`筛选器 ${declaration.id}: ${error}`);
  }
  declaration.default = selection;
}

function seedTimePointFilterDefault(
  declaration: Extract<FilterDeclaration, { type: 'timePoint' }>,
  value: PageParamValue | undefined,
): void {
  // 单点 times 输入的两端相同，取哪一端都一样；缺值时不写初值＝不筛。
  const point = value as { start?: string } | undefined;
  if (typeof point?.start !== 'string') {
    delete declaration.default;
    return;
  }
  const issue = validateTimePointValue(
    point.start,
    declaration.granularity,
    declaration.min,
    declaration.disableFuture !== false,
  );
  if (issue) {
    throw new Error(`筛选器 ${declaration.id}: ${issue}`);
  }
  declaration.default = point.start;
}
