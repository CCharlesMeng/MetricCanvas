import {
  assertNoQueryParamReferences,
  calendarEndpoint,
  dqeDefaultSort,
  type EffectiveQuery,
  isObjectDqeItem,
  type JsonObject,
  type JsonValue,
  normalizeQueryTime,
  objectDateBoundary,
  type QueryPeriod,
  QueryTimeRangeError,
  validateCalendarTimeRange,
} from '@metriccanvas/page/internal';
import { intersectQueryFilters } from '../query/intersect-filters';
import { DqeGatewayError, isRecord } from './errors';
import { encodeObjectQuery, type ObjectSortEncoder } from './object-query';
import { applyTableFilters, EmptyTableQuery } from './table-filters';

export type SearchEncoder = (
  item: JsonObject,
  search: NonNullable<EffectiveQuery['search']>,
) => JsonObject;

/**
 * 维度候选值的 DQE 查询项:只输出目标维度、不取指标,由上游完成维度
 * 枚举,适配器再去重。候选项不做时间收窄——候选值是维度取值域,不是
 * 某时间窗内的出现值;真实环境协议复验归 issue #3。
 */
export function dimensionValuesDqeItem(
  dimension: string,
  constraints?: Readonly<Record<string, readonly string[]>>,
): JsonObject {
  // 级联约束按上游维度 code 编成谓词:上游选了什么，下游候选值就只在
  // 那个范围里枚举。空选集合等同不约束，不发一条空的 dim_value_list。
  const dims = Object.entries(constraints ?? {})
    .filter(([name, values]): boolean => name !== dimension && values.length > 0)
    .map(([name, values]): { dim_name: string; dim_value_list: string[] } => ({ dim_name: name, dim_value_list: [...values] }));
  return {
    output_dims: [dimension],
    output_metrics: [],
    filter: { dims, metrics: [] },
    order: {},
  };
}

/** 在不改变页面查询定义的前提下，克隆并覆盖当前生效筛选。 */
export function effectiveDqeItem(query: EffectiveQuery): JsonObject {
  return encodedDqeItem(query);
}

export function encodedDqeItem(
  query: EffectiveQuery,
  encodeSearch?: SearchEncoder,
  encodeObjectSort?: ObjectSortEncoder,
): JsonObject {
  const combined = intersectQueryFilters(query);
  if (!combined) {
    throw new EmptyTableQuery();
  }
  const effective = combined;
  assertNoQueryParamReferences(effective.body);
  if (isObjectDqeItem(effective.body.dsl_list[0])) {
    return encodedObjectItem(effective, encodeSearch, encodeObjectSort);
  }
  return encodedMetricItem(effective, encodeSearch);
}

function encodedObjectItem(
  query: EffectiveQuery,
  encodeSearch: SearchEncoder | undefined,
  encodeSort?: ObjectSortEncoder,
): JsonObject {
  const item = encodeObjectQuery(query, encodeSort);
  if (!query.search || query.search.match === 'equals') {
    return item;
  }
  return encodeTableSearch(item, query.search, encodeSearch);
}

function encodedMetricItem(query: EffectiveQuery, encodeSearch?: SearchEncoder): JsonObject {
  const item = cloneJson(query.body.dsl_list[0]);
  for (const filter of query.bindingValues ?? query.filterValues) {
    if (filter.target === 'dimension') {
      setDimensionFilter(item, filter.queryField, filter.values, filter.operator);
    } else if (filter.target === 'metricRange') {
      setMetricRangeFilter(item, filter.metric, filter.from, filter.to);
    } else if (filter.target === 'dimensionRange') {
      setDimensionRangeFilter(item, filter.queryField, filter.from, filter.to);
    } else {
      setMetricTimeBinding(item, filter);
    }
  }
  normalizeMetricTime(item);
  if (!applyTableFilters(item, query.tableFilters)) {
    throw new EmptyTableQuery();
  }
  if (item.order !== undefined || query.pagination != null || query.sort != null) {
    item.order = metricOrder(item, query);
  }
  if (query.search) {
    return encodeTableSearch(item, query.search, encodeSearch);
  }
  return item;
}

/** Validate the final range after bindings, before either initial or repeated transport. */
function normalizeMetricTime(item: JsonObject): void {
  if (!isRecord(item.filter) || !isRecord(item.filter.time)) {
    return;
  }
  const time = item.filter.time;
  // A declaration without endpoints may be filled by a later applied filter.
  if (time.start === undefined && time.end === undefined) {
    return;
  }
  try {
    // ISO-week page cases use calendar endpoints and retain their transport period.
    const normalized = normalizeQueryTime(
      time.period === 'week' ? { ...time, period: 'day' } : time,
    );
    item.filter.time = {
      ...time,
      ...normalized,
      period: time.period === 'week' ? 'week' : normalized.period,
    };
  } catch (error) {
    if (!(error instanceof QueryTimeRangeError)) {
      throw error;
    }
    throw new DqeGatewayError('DQE_QUERY_REJECTED', `${error.code}: filter.time.${error.field}`);
  }
}

/** The metric service accepts one ordering field; reject unsupported rules before transport. */
function metricOrder(item: JsonObject, query: EffectiveQuery): JsonObject {
  let defaults: NonNullable<EffectiveQuery['sort']>;
  try {
    defaults = dqeDefaultSort(item);
  } catch (cause) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', String(cause));
  }
  const sort = query.sort ?? defaults;
  if (sort.length > 1) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', '指标 DQE 只支持 order_by_field/type 单字段排序');
  }
  const order = isRecord(item.order) ? { ...item.order } : {};
  delete order.order_by_field;
  delete order.type;
  if (sort[0]) {
    order.order_by_field = sort[0].queryField;
    order.type = sort[0].direction;
  }
  if (query.pagination) {
    Object.assign(order, query.pagination);
  }
  return order;
}

function searchPredicate(
  objectQuery: boolean,
  field: string,
  query: string,
  contains: boolean,
): JsonObject {
  if (objectQuery) {
    return { field_name: field, value_list: [query], operator: 'contains' };
  }
  return {
    dim_name: field,
    dim_value_list: [query],
    ...(contains ? { operator: 'contains' } : {}),
  };
}

function encodeTableSearch(
  item: JsonObject,
  search: NonNullable<EffectiveQuery['search']>,
  encodeSearch?: SearchEncoder,
): JsonObject {
  const contains = search.match !== 'equals';
  if (contains && encodeSearch != null) {
    return encodeSearch(item, structuredClone(search));
  }
  if (search.queryFields.length !== 1) {
    throw new DqeGatewayError(
      'DQE_CONFIG_ERROR',
      contains
        ? '多字段包含搜索需要配置 encodeSearch 以执行 OR 匹配'
        : '等值搜索只允许一个查询字段',
    );
  }
  if (item.filter !== undefined && !isRecord(item.filter)) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', '文本搜索要求结构化 filter');
  }
  const filter = ensureRecord(item, 'filter');
  const [field] = search.queryFields;
  const objectQuery = isObjectDqeItem(item);
  const key = objectQuery ? 'fields' : 'dims';
  const conditions = filter[key];
  if (conditions !== undefined && !Array.isArray(conditions)) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', `文本搜索要求 filter.${key} 数组`);
  }
  const predicate = searchPredicate(objectQuery, field, search.query, contains);
  // Add a conjunct; replacing a same-field page/header constraint would broaden its scope.
  filter[key] = [...(conditions ?? []), predicate];
  return item;
}

function setDimensionFilter(
  item: JsonObject,
  queryField: string,
  values: Array<string | number>,
  operator?: '=' | '!=',
): void {
  const filter = ensureRecord(item, 'filter');
  const existing = Array.isArray(filter.dims)
    ? filter.dims.filter(isRecord).map((entry): JsonObject => ({ ...entry }))
    : [];
  const index = existing.findIndex((entry): boolean => entry.dim_name === queryField);
  if (values.length === 0) {
    if (index >= 0) {
      existing.splice(index, 1);
    }
  } else {
    const next: JsonObject = { dim_name: queryField, dim_value_list: values };
    if (operator !== undefined) {
      // Explicit binding intent owns the comparison, including stale static flags.
      if (index >= 0) {
        delete existing[index].operator;
        delete existing[index].is_exclude;
      }
      if (operator === '!=') {
        next.is_exclude = true;
      }
    }
    if (index >= 0) {
      existing[index] = { ...existing[index], ...next };
    } else {
      existing.push(next);
    }
  }
  filter.dims = existing;
}

/**
 * 表头区间筛选:同一维度上的两条比较谓词(ADR-0086)。维度谓词带 operator
 * 的写法本仓既有页面已在用,这里沿用同一形状。
 */
function setDimensionRangeFilter(
  item: JsonObject,
  queryField: string,
  from: string | undefined,
  to: string | undefined,
): void {
  const filter = ensureRecord(item, 'filter');
  const existing = Array.isArray(filter.dims)
    ? filter.dims.filter(isRecord).filter((entry): boolean => entry.dim_name !== queryField)
    : [];
  if (from !== undefined) {
    existing.push({ dim_name: queryField, dim_value_list: [from], operator: '>=' });
  }
  if (to !== undefined) {
    existing.push({ dim_name: queryField, dim_value_list: [to], operator: '<=' });
  }
  filter.dims = existing;
}

/**
 * 数值区间落在 `filter.metrics` 上,两端各自成一条比较谓词(ADR-0085)。
 * 端点缺席即那一侧无界;重写前先清掉同名指标的既有条目,避免同一指标
 * 在多轮筛选后堆出互相矛盾的比较。
 */
function setMetricRangeFilter(
  item: JsonObject,
  metric: string,
  from: number | undefined,
  to: number | undefined,
): void {
  const filter = ensureRecord(item, 'filter');
  const existing = Array.isArray(filter.metrics)
    ? filter.metrics.filter(isRecord).filter((entry): boolean => entry.metric_name !== metric)
    : [];
  if (from !== undefined) {
    existing.push({ metric_name: metric, metric_value_list: [from], operator: '>=' });
  }
  if (to !== undefined) {
    existing.push({ metric_name: metric, metric_value_list: [to], operator: '<=' });
  }
  filter.metrics = existing;
}

function setMetricTimeBinding(
  item: JsonObject,
  predicate: Extract<EffectiveQuery['filterValues'][number], { target: 'time' }>,
): void {
  if (!predicate.queryField && !predicate.valueFormat) {
    setTimeFilter(item, predicate.value.from, predicate.value.to, predicate.period);
    return;
  }
  if (!predicate.queryField || !predicate.valueFormat) {
    throw new DqeGatewayError(
      'DQE_FILTER_BINDING_ERROR',
      '字段时间绑定必须同时声明 queryField 和 valueFormat',
    );
  }
  if (
    validateCalendarTimeRange(predicate.value, predicate.value.from.length === 7 ? 'month' : 'date')
      .length > 0
  ) {
    throw new DqeGatewayError('DQE_FILTER_BINDING_ERROR', '字段时间绑定要求合法的日或月范围');
  }
  const from = objectDateBoundary(
    calendarEndpoint(predicate.value.from, false),
    false,
    predicate.valueFormat,
  );
  const to = objectDateBoundary(
    calendarEndpoint(predicate.value.to, true),
    true,
    predicate.valueFormat,
  );
  if (
    !applyTableFilters(item, [
      { target: 'dimensionRange', queryField: predicate.queryField, from, to },
    ])
  ) {
    throw new EmptyTableQuery();
  }
}

function setTimeFilter(item: JsonObject, start: string, end: string, period?: QueryPeriod): void {
  const filter = ensureRecord(item, 'filter');
  if (!isRecord(filter.time)) {
    throw new DqeGatewayError(
      'DQE_FILTER_BINDING_ERROR',
      'time 筛选绑定要求原始 DQE 声明 filter.time，以保留 period/is_aggregate',
    );
  }
  filter.time = { ...filter.time, ...(period ? { period } : {}), start, end };
}

function ensureRecord(parent: JsonObject, key: string): JsonObject {
  const current = parent[key];
  if (current === undefined) {
    const created: JsonObject = {};
    parent[key] = created;
    return created;
  }
  if (!isRecord(current)) {
    throw new DqeGatewayError('DQE_FILTER_BINDING_ERROR', `DQE ${key} 必须是对象`);
  }
  const copy = { ...current };
  parent[key] = copy;
  return copy;
}

function cloneJson<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
