import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/stored-count-measures.json';
import type { DqeSimItemResult } from './execute';

type JsonRecord = Record<string, unknown>;

function filteredRows(dims: unknown): JsonRecord[] | undefined {
  if (!isInputArray(dims)) {
    return undefined;
  }
  let rows: JsonRecord[] = structuredClone(fixture.rows);
  for (const predicate of dims) {
    if (
      !isRecord(predicate) ||
      predicate.dim_name !== '存量区域' ||
      predicate.operator !== undefined
    ) {
      return undefined;
    }
    const values = predicate.dim_value_list;
    if (
      !isInputArray(values) ||
      !values.every((value): value is string => typeof value === 'string')
    ) {
      return undefined;
    }
    if (values.length > 0) {
      rows = rows.filter((row): boolean =>
        values.some((value): boolean => value === row['存量区域']),
      );
    }
  }
  return rows;
}

/** 原样返回现成数值，不实现聚合；仅认领该合成示例的固定投影。 */
export function executeStoredCountMeasures(item: unknown): DqeSimItemResult | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  if (
    JSON.stringify(item.output_dims) !== JSON.stringify(fixture.query.output_dims) ||
    JSON.stringify(item.output_metrics) !== '[]'
  ) {
    return undefined;
  }
  const filter = item.filter;
  const valid =
    isRecord(filter) &&
    filter.time === undefined &&
    JSON.stringify(filter.metrics) === '[]' &&
    isRecord(item.order) &&
    Object.keys(item.order).length === 0;
  const rows = valid ? filteredRows(filter.dims) : undefined;
  return {
    code: rows ? 'SUCCESS' : 'DQE_SIM_UNSUPPORTED_QUERY',
    data: rows ?? [],
    total_count: rows?.length ?? 0,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  };
}
