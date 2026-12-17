import fixtures from '../fixtures/chart-local-filter.json';
import type { DqeSimItemResult } from './execute';

interface ChartFilter {
  dim_name: string;
  dim_value_list: string[];
  operator?: string;
}

interface ChartFilterEnvelope {
  dims?: ChartFilter[];
  metrics?: unknown[];
  time?: unknown;
}

interface ValidChartFilter {
  dims: ChartFilter[];
  metrics: unknown[];
}

function isValidChartFilter(filter: ChartFilterEnvelope | undefined): filter is ValidChartFilter {
  if (!filter || !Array.isArray(filter.dims) || filter.time !== undefined) {
    return false;
  }
  return Array.isArray(filter.metrics) && filter.metrics.length === 0;
}

function isValidChartDimension(
  dimension: ChartFilter | undefined,
  filterableDims: readonly string[],
): dimension is ChartFilter {
  if (!dimension || !filterableDims.includes(dimension.dim_name)) {
    return false;
  }
  if (!Array.isArray(dimension.dim_value_list) || dimension.operator !== undefined) {
    return false;
  }
  return !dimension.dim_value_list.some((v: unknown): boolean => typeof v !== 'string');
}

/** Fixed synthetic data; unknown predicates fail instead of silently broadening. */
export function executeChartLocalFilter(input: unknown): DqeSimItemResult | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return undefined;
  }
  const item = input as Record<string, unknown>;
  const fixture = fixtures.find(
    (f): boolean =>
      JSON.stringify(item.output_dims) === JSON.stringify(f.output_dims) &&
      JSON.stringify(item.output_metrics) === JSON.stringify(f.output_metrics),
  );
  if (!fixture) {
    return undefined;
  }
  const result = (valid: boolean, data: Record<string, unknown>[]): DqeSimItemResult => ({
    code: valid ? 'SUCCESS' : 'DQE_SIM_UNSUPPORTED_QUERY',
    data,
    total_count: data.length,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  });
  const filter = item.filter as ChartFilterEnvelope | undefined;
  if (!isValidChartFilter(filter) || JSON.stringify(item.order) !== '{}') {
    return result(false, []);
  }
  const rows = filteredChartRows(fixture, filter.dims);
  if (!rows) {
    return result(false, []);
  }
  const outputs = [...fixture.output_dims, ...fixture.output_metrics];
  return result(
    true,
    rows.map((row): { [k: string]: unknown } =>
      Object.fromEntries(
        outputs.map((field): [string, unknown] => [field, (row as Record<string, unknown>)[field]]),
      ),
    ),
  );
}

function filteredChartRows(
  fixture: (typeof fixtures)[number],
  dimensions: ChartFilter[],
): Array<Record<string, unknown>> | undefined {
  let rows: Array<Record<string, unknown>> = fixture.rows;
  for (const dimension of dimensions) {
    if (!isValidChartDimension(dimension, fixture.filterableDims)) {
      return undefined;
    }
    if (dimension.dim_value_list.length > 0) {
      rows = rows.filter((row): boolean =>
        dimension.dim_value_list.includes(String(row[dimension.dim_name])),
      );
    }
  }
  return rows;
}
