import {
  matchesParamDeclaration,
  type PageParamDeclaration,
  type PageParamValue,
} from '@metriccanvas/page/internal';

/** 普通查询参数按接收页面的声明解释，URL 层仅编码一次。 */
export type PageParamValues = ReadonlyMap<string, PageParamValue>;

export interface PageParamState {
  values: PageParamValues;
  /** 未获得合法取值的参数 id；呈现层据此阻止相关取数并保留页面结构。 */
  missing: string[];
}

export function resolvePageParams(
  search: string,
  declarations: readonly PageParamDeclaration[],
  options: { strict?: boolean } = {},
): PageParamState {
  const query = new URLSearchParams(stripQuestionMark(search));
  const values = new Map<string, PageParamValue>();
  const missing: string[] = [];

  for (const declaration of declarations) {
    resolveParamDeclaration(declaration, query, options, values, missing);
  }
  return { values, missing };
}

function resolveParamDeclaration(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
  options: { strict?: boolean },
  values: Map<string, PageParamValue>,
  missing: string[],
): void {
  if (declaration.path) {
    resolveGroupedParam(declaration, query, values, missing);
    return;
  }
  if (declaration.value !== undefined || declaration.type === 'timeRange') {
    resolveFixedOrTimeRangeParam(declaration, values, missing);
    return;
  }
  if (declaration.type === 'time') {
    resolveTimePointParam(declaration, query, values, missing);
    return;
  }
  resolveScalarOrDimensionParam(declaration, query, options, values, missing);
}

function resolveGroupedParam(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
  values: Map<string, PageParamValue>,
  missing: string[],
): void {
  // 分组参数的保存值就是实际值。显式非法 URL 输入不回退到另一份报告。
  const hasQuery = query.has(declaration.id);
  const value = hasQuery ? readGroupedQueryValue(declaration, query) : declaration.value;
  if (matchesParamDeclaration(value, declaration)) {
    values.set(declaration.id, value);
    return;
  }
  if (value !== undefined || hasQuery || declaration.required) {
    missing.push(declaration.id);
  }
}

function readGroupedQueryValue(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
): PageParamValue | string[] | undefined {
  const entries = query.getAll(declaration.id);
  if (declaration.type === 'dimension') {
    return entries;
  }
  if (entries.length !== 1) {
    return undefined;
  }
  if (declaration.type === 'timeRange') {
    return parseTimeRange(entries[0]);
  }
  return parseParamValue(entries[0], declaration);
}

function resolveFixedOrTimeRangeParam(
  declaration: PageParamDeclaration,
  values: Map<string, PageParamValue>,
  missing: string[],
): void {
  const value = declaration.value;
  if (value !== undefined && matchesParamDeclaration(value, declaration)) {
    values.set(declaration.id, structuredClone(value));
    return;
  }
  if (value !== undefined || declaration.required !== false) {
    missing.push(declaration.id);
  }
}

function resolveTimePointParam(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
  values: Map<string, PageParamValue>,
  missing: string[],
): void {
  // 显式非法输入不回退默认月份，防止展示了另一统计期却看似成功。
  const value = query.has(declaration.id)
    ? (query.get(declaration.id) ?? undefined)
    : declaration.default;
  if (query.getAll(declaration.id).length > 1) {
    missing.push(declaration.id);
    return;
  }
  if (matchesParamDeclaration(value, declaration)) {
    values.set(declaration.id, value);
    return;
  }
  if (value !== undefined || declaration.required !== false) {
    missing.push(declaration.id);
  }
}

function resolveScalarOrDimensionParam(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
  options: { strict?: boolean },
  values: Map<string, PageParamValue>,
  missing: string[],
): void {
  const duplicateUnsupported =
    query.getAll(declaration.id).length > 1 &&
    !(declaration.type === 'dimension' && declaration.multiple);
  if (options.strict === true && duplicateUnsupported) {
    missing.push(declaration.id);
    return;
  }
  const parsed = parseScalarOrDimension(declaration, query);
  if (
    options.strict === true &&
    query.has(declaration.id) &&
    !matchesParamDeclaration(parsed, declaration)
  ) {
    missing.push(declaration.id);
    return;
  }
  const valid = matchesParamDeclaration(parsed, declaration) ? parsed : undefined;
  const value = valid ?? declaration.default;
  if (value !== undefined) {
    values.set(declaration.id, value);
    return;
  }
  if (declaration.required !== false) {
    missing.push(declaration.id);
  }
}

function parseScalarOrDimension(
  declaration: PageParamDeclaration,
  query: URLSearchParams,
): PageParamValue | string[] | undefined {
  if (declaration.type === 'dimension' && declaration.multiple === true) {
    return query.has(declaration.id) ? query.getAll(declaration.id) : undefined;
  }
  if (declaration.type === 'dimension' && query.getAll(declaration.id).length > 1) {
    return undefined;
  }
  return parseParamValue(query.get(declaration.id), declaration);
}

/** 目标页的参数查询串;跨页下钻 由它编码。 */
export function pageParamSearch(values: PageParamValues): string {
  const query = new URLSearchParams();
  for (const [id, value] of values) {
    if (Array.isArray(value)) {
      for (const item of value) {
        query.append(id, item);
      }
    } else {
      query.set(id, serializePageParam(value));
    }
  }
  return query.toString();
}

/** 时间区间在 URL 里是纯文本:单点写 `2026-03`,区间写 `2026-01..2026-06`。 */
export function serializePageParam(value: PageParamValue): string {
  if (typeof value !== 'object' || Array.isArray(value)) {
    return String(value);
  }
  return value.start === value.end ? value.start : `${value.start}..${value.end}`;
}

function parseTimeRange(raw: string): PageParamValue | undefined {
  const parts = raw.split('..');
  if (parts.length === 1) {
    return { start: parts[0], end: parts[0] };
  }
  return parts.length === 2 ? { start: parts[0], end: parts[1] } : undefined;
}

function parseParamValue(
  raw: string | null,
  declaration: PageParamDeclaration,
): PageParamValue | undefined {
  if (raw === null) {
    return undefined;
  }
  const text = raw;
  if (declaration.type === 'string' || declaration.type === 'dimension') {
    return text === '' ? undefined : text;
  }
  if (declaration.type === 'number') {
    const numeric = Number(text);
    return text.trim() !== '' && Number.isFinite(numeric) ? numeric : undefined;
  }
  if (text === 'true') {
    return true;
  }
  if (text === 'false') {
    return false;
  }
  return undefined;
}

function stripQuestionMark(search: string): string {
  return search.startsWith('?') ? search.slice(1) : search;
}

export { initializePageParams } from '@metriccanvas/data-execution/runtime';
