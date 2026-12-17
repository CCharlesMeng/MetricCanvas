import { readDemoFilter, unsupportedDemoFilter } from './demo-filter.mjs';

/** Local synthetic acceptance only: echo the effective predicates, never business data. */
export function iocHeaderFixture(item) {
  if (!item || typeof item !== 'object') {
    return undefined;
  }
  const period = periodFilterFixture(item);
  if (period) {
    return period;
  }
  if (JSON.stringify(item.output_dims) === JSON.stringify(['ioc-header-legacy-path'])) {
    return result(
      item,
      [{ 'ioc-header-legacy-path': 'North/One' }, { 'ioc-header-legacy-path': 'North/Two' }],
      ['ioc-header-legacy-path'],
      [],
    );
  }
  if (
    JSON.stringify(item.output_dims) === JSON.stringify(['ioc-header-month']) &&
    Array.isArray(item.output_metrics) &&
    !item.output_metrics.length
  ) {
    const values = Array.from(
      { length: 12 },
      (_, index) => `2026-${String(index + 1).padStart(2, '0')}`,
    );
    return result(
      item,
      values.map((value) => ({ 'ioc-header-month': value })),
      ['ioc-header-month'],
      [],
    );
  }
  if (
    !Array.isArray(item.output_dims) ||
    !item.output_dims.includes('ioc_header_scope') ||
    JSON.stringify(item.output_metrics) !== JSON.stringify(['ioc_header_count'])
  ) {
    return undefined;
  }
  const filter = readDemoFilter(item.filter);
  if (!filter) {
    return unsupportedDemoFilter();
  }
  return scopeResult(item, filter);
}

function scopeResult(item, { time, dims }) {
  const scope =
    [
      time ? `${time.start ?? ''} 至 ${time.end ?? ''}` : '',
      ...dims.map((d) => `${d.dim_name}=${d.dim_value_list.join(',')}`),
    ]
      .filter(Boolean)
      .join('；') || '无绑定条件';
  return result(
    item,
    [
      {
        ...Object.fromEntries(
          item.output_dims.map((field) => [
            field,
            dims.find((dim) => dim.dim_name === field)?.dim_value_list[0] ?? null,
          ]),
        ),
        ioc_header_scope: `合成 · ${scope}`,
        ioc_header_count: 1,
      },
    ],
    item.output_dims,
    ['ioc_header_count'],
  );
}
function isValidPeriodRange(pattern, time) {
  if (!pattern || !pattern.test(time.start) || !pattern.test(time.end)) {
    return false;
  }
  return time.start <= time.end;
}

/** Existing period-page demo: echo its two declared queries using the applied day/year grain. */
function periodFilterFixture(item) {
  if (
    JSON.stringify(item.output_dims) !== JSON.stringify(['entry']) ||
    !['["amount"]', '["unbound_amount"]'].includes(JSON.stringify(item.output_metrics))
  ) {
    return undefined;
  }
  const time = item.filter?.time;
  let pattern;
  if (time?.period === 'year') {
    pattern = /^\d{4}$/;
  } else if (time?.period === 'day') {
    pattern = /^\d{4}-\d{2}-\d{2}$/;
  } else {
    pattern = undefined;
  }
  if (!isValidPeriodRange(pattern, time)) {
    return undefined;
  }
  if (item.filter.dims?.length || item.filter.metrics?.length) {
    return undefined;
  }
  const metric = item.output_metrics[0];
  return result(item, [{ entry: `${time.start}~${time.end}`, [metric]: 42 }], ['entry'], [metric]);
}
function result(item, rows, dimensions, metrics) {
  const offset = item.order?.offset ?? 0;
  const limit = item.order?.limit ?? rows.length;
  return {
    code: 'SUCCESS',
    data: rows.slice(offset, offset + limit),
    total_count: rows.length,
    dqe: {
      columns: [
        ...dimensions.map((caption) => ({
          id: `demo.${caption}`,
          caption,
          data_type: 'STRING',
          type: 'dimension',
        })),
        ...metrics.map((caption) => ({
          id: `demo.${caption}`,
          caption,
          data_type: 'NUMBER',
          type: 'metric',
        })),
      ],
      orders: [],
      limit,
      offset,
      sql: null,
    },
  };
}
