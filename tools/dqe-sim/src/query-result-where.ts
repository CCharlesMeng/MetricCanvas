import fixture from '../fixtures/query-result-where-paged.json';
import type { DqeSimItemResult } from './execute';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (value: unknown, expected: string[]): boolean =>
  Array.isArray(value) &&
  value.length === expected.length &&
  expected.every((v, i): boolean => v === value[i]);
const reject = (): DqeSimItemResult => ({
  code: 'DQE_SIM_UNSUPPORTED_QUERY',
  retDesc: '分页级联示例只接受已声明字段、202610期间及已知项目编号集合',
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

/** Native HTTP fixture: order the population before slicing; predicates remain engine-owned. */
export function executeQueryResultWhere(value: unknown): DqeSimItemResult | undefined {
  if (!record(value)) {
    return undefined;
  }
  const kind = queryKind(value);
  if (!kind) {
    return undefined;
  }
  const main = kind === 'projects';
  if (
    !record(value.filter) ||
    !fixtureTime(value.filter.time) ||
    !Array.isArray(value.filter.dims) ||
    !Array.isArray(value.filter.metrics) ||
    value.filter.metrics.length ||
    !record(value.order)
  ) {
    return reject();
  }
  const order = value.order;
  const allowed = main
    ? ['项目编号', '项目名称', '状态', '启用', '日期', '采集时间', '金额', '时长']
    : ['项目编号', '项目名称', '金额', '得分'];
  if (!validProjectWindow(order, main)) {
    return reject();
  }
  const rows = queryPopulation(main, value.filter.dims);
  if (!rows) {
    return reject();
  }
  const sorted = sortDqeRows(rows, order, allowed, (a, b): number => a.localeCompare(b, 'zh-CN'));
  if (!sorted) {
    return reject();
  }
  return projectPage(main, sorted, order);
}

function queryKind(value: RecordValue): 'projects' | 'details' | undefined {
  const main =
    same(value.output_dims, ['项目编号', '项目名称', '状态', '启用', '日期', '采集时间']) &&
    same(value.output_metrics, ['金额', '时长']);
  const detail =
    same(value.output_dims, ['项目编号', '项目名称']) &&
    same(value.output_metrics, ['得分', '金额']);
  if (main) {
    return 'projects';
  }
  return detail ? 'details' : undefined;
}

function validProjectWindow(order: RecordValue, main: boolean): boolean {
  if (
    Object.keys(order).some(
      (key): boolean => !['order_by_field', 'type', 'limit', 'offset'].includes(key),
    )
  ) {
    return false;
  }
  const limit = order.limit;
  const offset = order.offset ?? 0;
  if (
    (limit !== undefined && (!Number.isSafeInteger(limit) || Number(limit) <= 0)) ||
    !Number.isSafeInteger(offset) ||
    Number(offset) < 0 ||
    (order.offset !== undefined && limit === undefined) ||
    (!main && (limit !== undefined || order.offset !== undefined))
  ) {
    return false;
  }
  return true;
}

function queryPopulation(main: boolean, dims: unknown[]): RecordValue[] | undefined {
  if (main) {
    if (dims.length) {
      return undefined;
    }
    return fixture.projects;
  }
  const dim = dims[0];
  if (
    dims.length !== 1 ||
    !record(dim) ||
    dim.dim_name !== '项目编号' ||
    !Array.isArray(dim.dim_value_list) ||
    !dim.dim_value_list.length ||
    'operator' in dim
  ) {
    return undefined;
  }
  const ids = dim.dim_value_list;
  if (
    !ids.every((id): boolean => fixture.projects.some((row): boolean => row['项目编号'] === id))
  ) {
    return undefined;
  }
  return fixture.details.filter((row): boolean => ids.includes(row['项目编号']));
}

function projectPage(main: boolean, rows: RecordValue[], order: RecordValue): DqeSimItemResult {
  const limit = order.limit;
  const offset = order.offset ?? 0;
  const total = rows.length;
  const page =
    limit === undefined ? rows : rows.slice(Number(offset), Number(offset) + Number(limit));
  return {
    code: 'SUCCESS',
    data: page.map((row): { [x: string]: unknown } => ({ ...row })),
    total_count: total,
    dqe: {
      columns: [
        ...['项目编号', '项目名称', '状态', '启用', '日期', '采集时间']
          .filter((name): boolean => main || ['项目编号', '项目名称'].includes(name))
          .map((name): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
            id: name,
            caption: name,
            data_type: 'STRING' as const,
            type: 'dimension' as const,
          })),
        ...(main ? ['金额', '时长'] : ['得分', '金额']).map(
          (name): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
            id: name,
            caption: name,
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

function fixtureTime(value: unknown): boolean {
  if (!record(value) || value.period !== 'month') {
    return false;
  }
  const canonical = fixture.month.replace(/^(?<year>\d{4})(?<month>\d{2})$/, '$<year>-$<month>');
  return [value.start, value.end].every(
    (endpoint): boolean => endpoint === fixture.month || endpoint === canonical,
  );
}
