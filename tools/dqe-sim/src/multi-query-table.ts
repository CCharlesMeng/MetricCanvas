import { isInputArray, isRecord, stringArray } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/multi-query-table.json';
import type { DqeSimItemResult } from './execute';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
const columns = [...Object.keys(fixture[0]), 'bidding_rank'];
// Business rank belongs to the full month domain, before table filters or paging.
const rankedOffices = [...fixture].sort(
  (a, b): number =>
    b.bidding_amount - a.bidding_amount || a.rep_office_code.localeCompare(b.rep_office_code),
);
const biddingRanks = new Map(
  rankedOffices.map((row, index): [string, number] => [row.rep_office_code, index + 1]),
);
const reject = (): DqeSimItemResult => ({
  code: 'DQE_SIM_UNSUPPORTED_QUERY',
  retDesc: '多查询表格仿真只接受声明字段、202609期间和已知编码集合',
  data: [],
  total_count: 0,
  dqe: {
    columns: [],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  },
});
function matchesMultiQuery(dims: unknown[], metrics: unknown): boolean {
  const same = (value: unknown, expected: string[]): boolean =>
    isInputArray(value) && JSON.stringify(value) === JSON.stringify(expected);
  const domain =
    same(dims, ['rep_office_code', 'rep_office_name', 'region_dept_name']) && same(metrics, []);
  const meeting =
    same(dims, ['rep_office_code', 'rep_office_name']) && same(metrics, ['analysis_meeting_rate']);
  const rankedBidding =
    same(dims, ['rep_office_code']) && same(metrics, ['bidding_amount', 'bidding_rank']);
  const measure =
    same(dims, ['rep_office_code']) &&
    isInputArray(metrics) &&
    metrics.length === 1 &&
    [
      'bidding_amount',
      'support_rate',
      'current_month_new_signed_amount',
      'project_initiation_rate',
    ].includes(String(metrics[0]));
  return domain || meeting || measure || rankedBidding;
}

/** Sim interprets ordinary DQE only; it has no pagedJoin orchestration. */
export function executeMultiQueryTable(item: unknown): DqeSimItemResult | undefined {
  if (
    !isRecord(item) ||
    !isInputArray(item.output_dims) ||
    !item.output_dims.includes('rep_office_code')
  ) {
    return undefined;
  }
  if (!matchesMultiQuery(item.output_dims, item.output_metrics)) {
    return undefined;
  }
  const dims = stringArray(item.output_dims);
  const metrics = stringArray(item.output_metrics);
  if (
    !dims?.every((v): boolean =>
      ['rep_office_code', 'rep_office_name', 'region_dept_name'].includes(v),
    ) ||
    !metrics?.every((v): boolean => columns.includes(v)) ||
    !isMonthlyFilter(item.filter) ||
    !isRecord(item.order)
  ) {
    return reject();
  }
  const offices = rankedOfficeRows(item.filter.dims);
  if (!offices) {
    return reject();
  }
  const rows = filterMeasures(offices, metrics, item.filter.metrics);
  if (!rows) {
    return reject();
  }
  const order = item.order;
  const sorted = sortDqeRows(rows, order, [...dims, ...metrics]);
  if (!sorted) {
    return reject();
  }
  return officePage(sorted, order, dims, metrics);
}

function isMonthlyFilter(filter: unknown): filter is { dims: unknown[]; metrics: unknown[] } {
  if (
    !isRecord(filter) ||
    !isRecord(filter.time) ||
    String(filter.time.start).replaceAll('-', '') !== '202609' ||
    String(filter.time.end).replaceAll('-', '') !== '202609' ||
    !isInputArray(filter.dims) ||
    !isInputArray(filter.metrics)
  ) {
    return false;
  }
  return true;
}

function rankedOfficeRows(dimensions: unknown[]): RecordValue[] | undefined {
  let rows: RecordValue[] = fixture.map(
    (row): typeof row & { bidding_rank: number | undefined } => ({
      ...row,
      bidding_rank: biddingRanks.get(row.rep_office_code),
    }),
  );
  for (const f of dimensions) {
    if (
      !isRecord(f) ||
      f.dim_name !== 'rep_office_code' ||
      !isInputArray(f.dim_value_list) ||
      !f.dim_value_list.length ||
      !f.dim_value_list.every((v): boolean =>
        fixture.some((row): boolean => row.rep_office_code === v),
      )
    ) {
      return undefined;
    }
    const offices = f.dim_value_list;
    rows = rows.filter((row): boolean => offices.includes(row.rep_office_code));
  }
  return rows;
}

function filterMeasures(
  offices: RecordValue[],
  metrics: unknown[],
  filters: unknown[],
): RecordValue[] | undefined {
  let rows = offices;
  for (const f of filters) {
    if (
      !isRecord(f) ||
      !metrics.includes(f.metric_name) ||
      !['>=', '<='].includes(String(f.operator)) ||
      !isInputArray(f.metric_value_list) ||
      f.metric_value_list.length !== 1 ||
      typeof f.metric_value_list[0] !== 'number'
    ) {
      return undefined;
    }
    const threshold = f.metric_value_list[0];
    rows = rows.filter(
      (row): boolean =>
        typeof row[String(f.metric_name)] === 'number' &&
        (f.operator === '>='
          ? Number(row[String(f.metric_name)]) >= threshold
          : Number(row[String(f.metric_name)]) <= threshold),
    );
  }
  return rows;
}

function officePage(
  rows: RecordValue[],
  order: RecordValue,
  dims: string[],
  metrics: string[],
): DqeSimItemResult {
  const total = rows.length;
  const offset = order.offset ?? 0;
  const limit = order.limit;
  if (
    !Number.isSafeInteger(offset) ||
    Number(offset) < 0 ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || Number(limit) < 1))
  ) {
    return reject();
  }
  const page =
    limit === undefined ? rows : rows.slice(Number(offset), Number(offset) + Number(limit));
  return {
    code: 'SUCCESS',
    data: page.map(
      (row): RecordValue =>
        Object.fromEntries([...dims, ...metrics].map((v): [string, unknown] => [v, row[v]])),
    ),
    total_count: total,
    dqe: {
      columns: [
        ...dims.map(
          (id): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
            id,
            caption: id,
            data_type: 'STRING' as const,
            type: 'dimension' as const,
          }),
        ),
        ...metrics.map(
          (id): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
            id,
            caption: id,
            data_type: 'NUMBER' as const,
            type: 'metric' as const,
          }),
        ),
      ],
      orders: [],
      limit: limit === undefined ? -1 : Number(limit),
      offset: limit === undefined ? -1 : Number(offset),
      sql: null,
    },
  };
}
