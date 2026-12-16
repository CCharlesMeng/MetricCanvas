import { isInputArray, isRecord, stringArray } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/record-query-params.json';
import type { DqeSimItemResult } from './execute';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
type RawRow = Record<string, string | number>;
const failure = (): DqeSimItemResult => ({
  code: 'DQE_SIM_UNSUPPORTED_QUERY',
  data: [],
  total_count: 0,
  retDesc: '审批人参数模拟查询不支持此声明',
  dqe: {
    columns: [],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  },
});

/** Exact object and supplemental signatures; all rows stay in the simulator. */
export function executeRecordQueryParams(input: unknown): DqeSimItemResult | undefined {
  if (!isRecord(input)) {
    return undefined;
  }
  const object = input.query_type === 'object' && input.object_type === fixture.objectType;
  const basic =
    input.query_type === undefined &&
    JSON.stringify(input.output_dims) === JSON.stringify(fixture.basicFields);
  if (!object && !basic) {
    return undefined;
  }
  try {
    const fields = outputFields(input, object);
    const filter = input.filter;
    if (!isRecord(filter)) {
      return failure();
    }
    const conditions = object ? filter.fields : filter.dims;
    if (!isInputArray(conditions)) {
      return failure();
    }
    if (!object && JSON.stringify(input.output_metrics) !== '[]') {
      return failure();
    }
    if (!object && JSON.stringify(filter.metrics) !== '[]') {
      return failure();
    }
    const source: RawRow[] = object ? fixture.approvals : fixture.basics;
    const rows = source.filter((row): boolean =>
      conditions.every((condition): boolean => matches(row, condition, fields, object)),
    );
    return windowResult(input, rows, fields);
  } catch {
    return failure();
  }
}
function outputFields(input: RecordValue, object: boolean): string[] {
  const fields = stringArray(object ? input.output_fields : input.output_dims);
  const allowed = object ? fixture.approvalFields : fixture.basicFields;
  if (!fields?.length || fields.some((field): boolean => !allowed.includes(field))) {
    throw new Error('fields');
  }
  return fields;
}
function matches(row: RawRow, condition: unknown, fields: string[], object: boolean): boolean {
  if (!isRecord(condition)) {
    throw new Error('condition');
  }
  const name = object ? condition.field_name : condition.dim_name;
  const values = object ? condition.value_list : condition.dim_value_list;
  if (typeof name !== 'string' || !fields.includes(name) || !isInputArray(values)) {
    throw new Error('predicate');
  }
  if ((condition.operator ?? '=') !== '=' || condition.is_exclude === true) {
    throw new Error('operator');
  }
  return values.includes(row[name]);
}
function windowResult(input: RecordValue, rows: RawRow[], fields: string[]): DqeSimItemResult {
  const order = input.order;
  if (!isRecord(order)) {
    return failure();
  }
  const sorted = sortDqeRows(rows, order, fields);
  if (!sorted) {
    return failure();
  }
  const offset = order.offset ?? 0;
  const limit = order.limit ?? Math.max(1, rows.length);
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
    return failure();
  }
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
    return failure();
  }
  return {
    code: 'SUCCESS',
    data: sorted
      .slice(offset, offset + limit)
      .map((row): { [k: string]: string | number } =>
        Object.fromEntries(fields.map((field): [string, string | number] => [field, row[field]])),
      ),
    total_count: rows.length,
    dqe: {
      columns: [],
      orders: [],
      limit,
      offset,
      sql: null,
    },
  };
}
