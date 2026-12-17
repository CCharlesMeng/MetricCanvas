import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/query-result-where-paged.json';
import type { DqeSimItemResult } from './execute';
import { isWindowInteger } from './page-window';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
const same = (value: unknown, expected: string[]): boolean =>
  isInputArray(value) &&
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
  if (!isRecord(value)) {
    return undefined;
  }
  const kind = queryKind(value);
  if (!kind) {
    return undefined;
  }
  const main = kind === 'projects';
  if (!isRecord(value.filter) || !fixtureTime(value.filter.time) || !isRecord(value.order)) {
    return reject();
  }
  if (
    !isInputArray(value.filter.dims) ||
    !isInputArray(value.filter.metrics) ||
    value.filter.metrics.length > 0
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

type ProjectOrder = RecordValue & { limit?: number; offset?: number | null };

function validProjectWindow(order: RecordValue, main: boolean): order is ProjectOrder {
  if (
    Object.keys(order).some(
      (key): boolean => !['order_by_field', 'type', 'limit', 'offset'].includes(key),
    )
  ) {
    return false;
  }
  const limit = order.limit;
  const offset = order.offset ?? 0;
  if ((limit !== undefined && !isWindowInteger(limit, 1)) || !isWindowInteger(offset, 0)) {
    return false;
  }
  if (order.offset !== undefined && limit === undefined) {
    return false;
  }
  if (!main && (limit !== undefined || order.offset !== undefined)) {
    return false;
  }
  return true;
}

function extractProjectIds(dims: unknown[]): unknown[] | undefined {
  if (dims.length !== 1) {
    return undefined;
  }
  const dim = dims[0];
  if (!isRecord(dim) || dim.dim_name !== '项目编号' || 'operator' in dim) {
    return undefined;
  }
  if (!isInputArray(dim.dim_value_list) || dim.dim_value_list.length === 0) {
    return undefined;
  }
  return dim.dim_value_list;
}

function queryPopulation(main: boolean, dims: unknown[]): RecordValue[] | undefined {
  if (main) {
    if (dims.length > 0) {
      return undefined;
    }
    return fixture.projects;
  }
  const ids = extractProjectIds(dims);
  if (!ids) {
    return undefined;
  }
  if (!ids.every((id): boolean => fixture.projects.some((row): boolean => row.项目编号 === id))) {
    return undefined;
  }
  return fixture.details.filter((row): boolean => ids.includes(row.项目编号));
}

function projectPage(main: boolean, rows: RecordValue[], order: ProjectOrder): DqeSimItemResult {
  const limit = order.limit;
  const offset = order.offset ?? 0;
  const total = rows.length;
  const page = limit === undefined ? rows : rows.slice(offset, offset + limit);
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
      limit: limit === undefined ? -1 : limit,
      offset: limit === undefined ? -1 : offset,
      sql: null,
    },
  };
}

function fixtureTime(value: unknown): boolean {
  if (!isRecord(value) || value.period !== 'month') {
    return false;
  }
  const canonical = fixture.month.replace(/^(?<year>\d{4})(?<month>\d{2})$/, '$<year>-$<month>');
  return [value.start, value.end].every(
    (endpoint): boolean => endpoint === fixture.month || endpoint === canonical,
  );
}
