import tables from '../fixtures/query-modes.json';
import type { DqeSimItemResult } from './execute';

type RecordValue = Record<string, unknown>;
type DemoTable = (typeof tables)[keyof typeof tables];
function record(value: unknown): value is RecordValue {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function result(valid: boolean, rows: RecordValue[]): DqeSimItemResult {
  return {
    code: valid ? 'SUCCESS' : 'DQE_SIM_UNSUPPORTED_QUERY',
    data: rows,
    total_count: 0,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  };
}
function tableFor(item: RecordValue): DemoTable | undefined {
  return Object.values(tables).find(
    (table): boolean => JSON.stringify(item.output_metrics) === JSON.stringify([table.metric]),
  );
}
function narrowedRows(table: DemoTable, dims: unknown): RecordValue[] | undefined {
  if (!Array.isArray(dims)) {
    return undefined;
  }
  let rows: RecordValue[] = table.rows;
  for (const dim of dims) {
    if (!record(dim) || dim.dim_name !== table.regionField || dim.operator !== undefined) {
      return undefined;
    }
    const values = dim.dim_value_list;
    if (
      !Array.isArray(values) ||
      !values.length ||
      values.some((value): boolean => !['east', 'south'].includes(value))
    ) {
      return undefined;
    }
    rows = rows.filter((row): boolean => values.includes(row[table.regionField]));
  }
  return rows;
}
/** Two separate synthetic tables; the requested business metric resolves its table. */
export function executeQueryModes(value: unknown): DqeSimItemResult | undefined {
  if (!record(value)) {
    return undefined;
  }
  const table = tableFor(value);
  if (!table) {
    return undefined;
  }
  const summary = JSON.stringify(value.output_dims) === '[]';
  if (!summary && JSON.stringify(value.output_dims) !== '["月份"]') {
    return result(false, []);
  }
  if (
    !record(value.filter) ||
    JSON.stringify(value.filter.metrics) !== '[]' ||
    value.filter.time !== undefined ||
    JSON.stringify(value.order) !== '{}'
  ) {
    return result(false, []);
  }
  const rows = narrowedRows(table, value.filter.dims);
  if (!rows) {
    return result(false, []);
  }
  if (!rows.length) {
    return result(true, []);
  }
  if (summary) {
    return result(true, [
      { [table.metric]: rows.reduce((total, row): number => total + Number(row[table.metric]), 0) },
    ]);
  }
  return result(
    true,
    rows.map((row): { [x: string]: unknown; 月份: unknown } => ({
      月份: row['月份'],
      [table.metric]: row[table.metric],
    })),
  );
}
