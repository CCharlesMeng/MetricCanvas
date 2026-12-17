import type { EffectiveQuery, JsonObject, JsonValue } from '@metriccanvas/page/internal';

function record(value?: JsonValue): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function entries(value?: JsonValue): JsonObject[] {
  return Array.isArray(value) ? value.map(record) : [];
}
type TableFilterPredicate = NonNullable<EffectiveQuery['tableFilters']>[number];
interface ScalarBound {
  value: number;
  strict: boolean;
}

function compareBound(
  operator: string,
  value: string | number,
  bound?: JsonValue,
): boolean {
  if (typeof bound !== typeof value || (typeof bound !== 'number' && typeof bound !== 'string')) {
    throw unsupported();
  }
  if (operator === '>=') {
    return value >= bound;
  }
  if (operator === '<=') {
    return value <= bound;
  }
  if (operator === '>') {
    return value > bound;
  }
  return value < bound;
}

const COMPARISON_OPERATORS = new Set(['>=', '<=', '>', '<']);

function matchesOperator(operator: JsonValue, list: JsonValue[], value: string | number): boolean {
  if (operator === '=' || operator === 'in' || operator === 'IN') {
    return list.includes(value);
  }
  const op = String(operator);
  if (COMPARISON_OPERATORS.has(op) && list.length === 1) {
    return compareBound(op, value, list[0]);
  }
  throw unsupported();
}

function accepts(entry: JsonObject, value: string | number): boolean {
  const list = Array.isArray(entry.dim_value_list) ? entry.dim_value_list : [];
  const accepted = matchesOperator(entry.operator ?? '=', list, value);
  if (entry.is_aggregate === true) {
    throw unsupported();
  }
  return entry.is_exclude === true ? !accepted : accepted;
}
export class TableFilterConflict extends Error {
  readonly code = 'DQE_FILTER_BINDING_ERROR';
}
function unsupported(): Error {
  return new TableFilterConflict('现有业务条件不能无损合并表头筛选');
}

function isJsonObjectValue(value: JsonValue): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function ensureFilterRecord(item: JsonObject): JsonObject {
  if (item.filter !== undefined && !isJsonObjectValue(item.filter)) {
    throw unsupported();
  }
  const filter = record(item.filter);
  if (filter.dims !== undefined && !Array.isArray(filter.dims)) {
    throw unsupported();
  }
  if (filter.metrics !== undefined && !Array.isArray(filter.metrics)) {
    throw unsupported();
  }
  item.filter = filter;
  return filter;
}

function applyDimensionPredicate(
  filter: JsonObject,
  predicate: Extract<TableFilterPredicate, { target: 'dimension' }>,
): boolean {
  const dims = entries(filter.dims);
  const existing = dims.filter((d): boolean => d.dim_name === predicate.queryField);
  const values = predicate.values.filter((v): boolean => existing.every((d): boolean => accepts(d, v)));
  if (!values.length) {
    return false;
  }
  filter.dims = [
    ...dims.filter((d): boolean => d.dim_name !== predicate.queryField),
    { dim_name: predicate.queryField, dim_value_list: values },
  ];
  return true;
}

interface RangeBounds {
  from?: string | number;
  to?: string | number;
}

function appendRangeEntries(
  fieldKey: 'dim_name' | 'metric_name',
  listKey: 'dim_value_list' | 'metric_value_list',
  field: string,
  { from, to }: RangeBounds,
  existing?: JsonValue,
): JsonObject[] {
  const next = entries(existing);
  if (from !== undefined) {
    next.push({ [fieldKey]: field, [listKey]: [from], operator: '>=' });
  }
  if (to !== undefined) {
    next.push({ [fieldKey]: field, [listKey]: [to], operator: '<=' });
  }
  return next;
}

function applyTablePredicate(filter: JsonObject, predicate: TableFilterPredicate): boolean {
  if (predicate.target === 'dimension') {
    return applyDimensionPredicate(filter, predicate);
  }
  if (predicate.target === 'dimensionRange') {
    filter.dims = appendRangeEntries(
      'dim_name',
      'dim_value_list',
      predicate.queryField,
      { from: predicate.from, to: predicate.to },
      filter.dims,
    );
    return true;
  }
  if (predicate.target === 'metricRange') {
    filter.metrics = appendRangeEntries(
      'metric_name',
      'metric_value_list',
      predicate.metric,
      { from: predicate.from, to: predicate.to },
      filter.metrics,
    );
    return true;
  }
  throw unsupported();
}

/** Additional table predicates are AND constraints; false means a proven empty intersection. */
export function applyTableFilters(
  item: JsonObject,
  filters: EffectiveQuery['tableFilters'],
): boolean {
  if (!filters?.length) {
    return true;
  }
  const filter = ensureFilterRecord(item);
  for (const predicate of filters) {
    if (!applyTablePredicate(filter, predicate)) {
      return false;
    }
  }
  return (
    !impossibleIntervals(entries(filter.dims), 'dim_name', 'dim_value_list') &&
    !impossibleIntervals(entries(filter.metrics), 'metric_name', 'metric_value_list')
  );
}
export class EmptyTableQuery extends Error {}

function numericBoundEntry(
  entry: JsonObject,
  list: string,
): { value: number; operator: JsonValue } | undefined {
  const bounds = entry[list];
  if (entry.is_exclude === true || entry.is_aggregate === true) {
    return undefined;
  }
  if (!Array.isArray(bounds) || bounds.length !== 1) {
    return undefined;
  }
  const value = bounds[0];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return { value, operator: entry.operator ?? '=' };
}

function tightenLower(value: number, strict: boolean, current?: ScalarBound): ScalarBound {
  if (!current) {
    return { value, strict };
  }
  if (value > current.value || (value === current.value && strict)) {
    return { value, strict };
  }
  return current;
}

function tightenUpper(value: number, strict: boolean, current?: ScalarBound): ScalarBound {
  if (!current) {
    return { value, strict };
  }
  if (value < current.value || (value === current.value && strict)) {
    return { value, strict };
  }
  return current;
}

function isFieldIntervalImpossible(fieldEntries: JsonObject[], list: string): boolean {
  let lower: ScalarBound | undefined;
  let upper: ScalarBound | undefined;
  for (const entry of fieldEntries) {
    const parsed = numericBoundEntry(entry, list);
    if (!parsed) {
      continue;
    }
    const { value, operator } = parsed;
    if (operator === '>' || operator === '>=' || operator === '=') {
      lower = tightenLower(value, operator === '>', lower);
    }
    if (operator === '<' || operator === '<=' || operator === '=') {
      upper = tightenUpper(value, operator === '<', upper);
    }
  }
  if (!lower || !upper) {
    return false;
  }
  if (lower.value > upper.value) {
    return true;
  }
  return lower.value === upper.value && (lower.strict || upper.strict);
}

/** Only prove emptiness for scalar intervals we understand; keep other predicates intact. */
function impossibleIntervals(values: JsonObject[], name: string, list: string): boolean {
  for (const field of new Set(values.map((value): JsonValue => value[name]))) {
    if (
      isFieldIntervalImpossible(
        values.filter((value): boolean => value[name] === field),
        list,
      )
    ) {
      return true;
    }
  }
  return false;
}
