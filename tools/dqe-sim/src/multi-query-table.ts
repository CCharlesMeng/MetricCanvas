import { isInputArray, isRecord, stringArray } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/multi-query-table.json';
import type { DqeSimItemResult } from './execute';
import { isWindowInteger } from './page-window';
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
  if (!dims || !metrics) {
    return reject();
  }
  const validDims = dims.every((v): boolean =>
    ['rep_office_code', 'rep_office_name', 'region_dept_name'].includes(v),
  );
  const validMetrics = metrics.every((v): boolean => columns.includes(v));
  if (!validDims || !validMetrics) {
    return reject();
  }
  if (!isMonthlyFilter(item.filter) || !isRecord(item.order)) {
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
  if (!isRecord(filter) || !isRecord(filter.time)) {
    return false;
  }
  const start = String(filter.time.start).replaceAll('-', '');
  const end = String(filter.time.end).replaceAll('-', '');
  if (start !== '202609' || end !== '202609') {
    return false;
  }
  return isInputArray(filter.dims) && isInputArray(filter.metrics);
}

function extractOfficeCodes(filterItem: unknown): unknown[] | undefined {
  if (!isRecord(filterItem) || filterItem.dim_name !== 'rep_office_code') {
    return undefined;
  }
  const values = filterItem.dim_value_list;
  if (!isInputArray(values) || values.length === 0) {
    return undefined;
  }
  const allKnown = values.every((v): boolean =>
    fixture.some((row): boolean => row.rep_office_code === v),
  );
  return allKnown ? values : undefined;
}

function rankedOfficeRows(dimensions: unknown[]): RecordValue[] | undefined {
  let rows: RecordValue[] = fixture.map(
    (row): typeof row & { bidding_rank?: number } => ({
      ...row,
      bidding_rank: biddingRanks.get(row.rep_office_code),
    }),
  );
  for (const f of dimensions) {
    const offices = extractOfficeCodes(f);
    if (!offices) {
      return undefined;
    }
    rows = rows.filter((row): boolean => offices.includes(row.rep_office_code));
  }
  return rows;
}

interface ParsedMeasureFilter {
  field: string;
  operator: '>=' | '<=';
  threshold: number;
}

function parseMeasureFilter(
  filterItem: unknown,
  metrics: unknown[],
): ParsedMeasureFilter | undefined {
  if (!isRecord(filterItem) || !metrics.includes(filterItem.metric_name)) {
    return undefined;
  }
  if (filterItem.operator !== '>=' && filterItem.operator !== '<=') {
    return undefined;
  }
  const values = filterItem.metric_value_list;
  if (!isInputArray(values) || values.length !== 1 || typeof values[0] !== 'number') {
    return undefined;
  }
  return {
    field: String(filterItem.metric_name),
    operator: filterItem.operator,
    threshold: values[0],
  };
}

function filterMeasures(
  offices: RecordValue[],
  metrics: unknown[],
  filters: unknown[],
): RecordValue[] | undefined {
  let rows = offices;
  for (const f of filters) {
    const parsed = parseMeasureFilter(f, metrics);
    if (!parsed) {
      return undefined;
    }
    rows = rows.filter((row): boolean => {
      const value = row[parsed.field];
      return (
        typeof value === 'number' &&
        (parsed.operator === '>=' ? value >= parsed.threshold : value <= parsed.threshold)
      );
    });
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
  if (!isWindowInteger(offset, 0) || (limit !== undefined && !isWindowInteger(limit, 1))) {
    return reject();
  }
  const page = limit === undefined ? rows : rows.slice(offset, offset + limit);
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
      limit: limit === undefined ? -1 : limit,
      offset: limit === undefined ? -1 : offset,
      sql: null,
    },
  };
}
