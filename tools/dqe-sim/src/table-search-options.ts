import { isInputArray, isRecord, stringArray } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/table-search-options.json';
import type { DqeSimItemResult } from './execute';
import { isWindowInteger } from './page-window';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
const dimensions = ['search_demo_code', 'search_demo_name', 'search_demo_owner'];
const metrics = ['search_demo_amount'];

function searchPredicate(input: unknown): ((row: RecordValue) => boolean) | undefined {
  if (!isRecord(input) || !dimensions.includes(String(input.dim_name))) {
    return undefined;
  }
  const { operator } = input;
  if (operator !== undefined && operator !== 'contains') {
    return undefined;
  }
  const values = stringArray(input.dim_value_list);
  if (!values?.length) {
    return undefined;
  }
  const field = String(input.dim_name);
  if (operator === 'contains') {
    const terms = values.map((value): string => value.toLowerCase());
    return (row: RecordValue): boolean => {
      const value = String(row[field]).toLowerCase();
      return terms.some((term): boolean => value.includes(term));
    };
  }
  return (row: RecordValue): boolean =>
    typeof row[field] === 'string' && values.includes(row[field]);
}

function pageWindow(order: RecordValue): { offset: number; end?: number } | undefined {
  const offset = order.offset ?? 0;
  const limit = order.limit;
  if (!isWindowInteger(offset, 0)) {
    return undefined;
  }
  if (limit !== undefined && !isWindowInteger(limit, 1)) {
    return undefined;
  }
  return {
    offset,
    end: limit === undefined ? undefined : offset + limit,
  };
}

/** Synthetic acceptance for dimension conditions and pagination. */
export function executeTableSearchOptions(input: unknown): DqeSimItemResult | undefined {
  if (
    !isRecord(input) ||
    JSON.stringify(input.output_dims) !== JSON.stringify(dimensions) ||
    JSON.stringify(input.output_metrics) !== JSON.stringify(metrics)
  ) {
    return undefined;
  }
  const result = (valid: boolean, data: RecordValue[], count = data.length): DqeSimItemResult => ({
    code: valid ? 'SUCCESS' : 'DQE_SIM_UNSUPPORTED_QUERY',
    data,
    total_count: count,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  });
  if (!isRecord(input.filter) || !isInputArray(input.filter.dims) || !isRecord(input.order)) {
    return result(false, []);
  }
  const hasUnexpectedMetrics =
    input.filter.metrics !== undefined && JSON.stringify(input.filter.metrics) !== '[]';
  if (hasUnexpectedMetrics || input.filter.time !== undefined) {
    return result(false, []);
  }
  const window = pageWindow(input.order);
  if (!window) {
    return result(false, []);
  }
  let rows: RecordValue[] = [...fixture];
  for (const predicate of input.filter.dims) {
    const matches = searchPredicate(predicate);
    if (!matches) {
      return result(false, []);
    }
    rows = rows.filter(matches);
  }
  const order = input.order;
  const sorted = sortDqeRows(rows, order, [...dimensions, ...metrics]);
  if (!sorted) {
    return result(false, []);
  }
  return result(true, sorted.slice(window.offset, window.end), sorted.length);
}
