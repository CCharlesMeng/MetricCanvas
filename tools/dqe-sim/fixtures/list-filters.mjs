// Shared with the tarball consumer host, which runs plain Node without the TS simulator.
const comparisons = new Map([
  ['>=', (left, right) => left >= right],
  ['<=', (left, right) => left <= right],
  ['>', (left, right) => left > right],
  ['<', (left, right) => left < right],
]);

function operatorLabel(value) {
  return typeof value === 'object' && value !== null ? '格式无效' : String(value);
}

function isEntryWithStringField(entry, field) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return false;
  }
  return typeof entry[field] === 'string';
}

function metricPredicate(entry, known) {
  if (!isEntryWithStringField(entry, 'metric_name')) {
    return { error: '指标筛选格式无效' };
  }
  const name = entry.metric_name;
  if (!known.has(name)) {
    return { error: `不支持的指标筛选:${name}` };
  }
  const operator = comparisons.get(entry.operator);
  if (!operator) {
    return { error: `不支持的比较算子:${operatorLabel(entry.operator)}` };
  }
  const bounds = entry.metric_value_list;
  if (!Array.isArray(bounds) || bounds.length !== 1 || typeof bounds[0] !== 'number') {
    return { error: `指标筛选 ${name} 需要单个数值端点` };
  }
  const [bound] = bounds;
  return { matches: (row) => typeof row[name] === 'number' && operator(row[name], bound) };
}

/** ADR-0085. Refuse invalid filters even after an earlier predicate matched no rows. */
export function filterFixtureMetrics(rows, metrics, known) {
  if (metrics === undefined) {
    return { rows };
  }
  if (!Array.isArray(metrics)) {
    return { error: 'filter.metrics 必须是数组' };
  }
  let filtered = rows;
  for (const entry of metrics) {
    const predicate = metricPredicate(entry, known);
    if ('error' in predicate) {
      return predicate;
    }
    filtered = filtered.filter(predicate.matches);
  }
  return { rows: filtered };
}

/** ADR-0086. Dimensions use either a set of labels or one range endpoint. */
export function filterListDimensions(fixture, dims) {
  const filterable = new Set([...fixture.filterableDims, ...fixture.output_dims]);
  let rows = fixture.rows;
  for (const entry of dims) {
    const predicate = dimensionPredicate(entry, filterable);
    if ('error' in predicate) {
      return predicate;
    }
    if (predicate.matches) {
      rows = rows.filter(predicate.matches);
    }
  }
  return { rows };
}

function dimensionPredicate(entry, filterable) {
  if (!isEntryWithStringField(entry, 'dim_name')) {
    return { error: '维度筛选格式无效' };
  }
  const name = entry.dim_name;
  if (!filterable.has(name)) {
    return { error: `机会点清单不支持的维度筛选:${name}` };
  }
  const values = entry.dim_value_list;
  if (!Array.isArray(values) || !values.every((value) => typeof value === 'string')) {
    return { error: `维度筛选 ${name} 必须是字符串数组` };
  }
  if (!values.length) {
    return {};
  }
  const value = (row) => String(row[name] ?? '');
  if (entry.operator === undefined) {
    return { matches: (row) => values.includes(value(row)) };
  }
  if (values.length !== 1) {
    return { error: `维度区间筛选 ${name} 需要单个端点` };
  }
  if (entry.operator === '>=') {
    return { matches: (row) => value(row) >= values[0] };
  }
  if (entry.operator === '<=') {
    return { matches: (row) => value(row) <= values[0] };
  }
  return { error: `不支持的维度比较算子:${operatorLabel(entry.operator)}` };
}
