import september from '../fixtures/business-sdt-cascade.json';
import october from '../fixtures/business-sdt-cascade-october.json';
import type { DqeSimItemResult } from './execute';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const normalizeMonth = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-?(?:0[1-9]|1[0-2])$/.test(value)) {
    return undefined;
  }
  return value.replace('-', '');
};
const same = (actual: unknown, expected: string[]): boolean =>
  Array.isArray(actual) &&
  actual.length === expected.length &&
  expected.every((value): boolean => actual.includes(value));

const reject = (): DqeSimItemResult => ({
  code: 'DQE_SIM_UNSUPPORTED_QUERY',
  data: [],
  total_count: 0,
  retDesc: '商务SDT仿真不支持该查询条件',
  dqe: {
    columns: [],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  },
});

/** Normal DQE requests only; the simulator never executes cascade or compute. */
export function executeBusinessSdt(
  value: unknown,
  scenario = 'normal',
): DqeSimItemResult | undefined {
  if (
    !record(value) ||
    !Array.isArray(value.output_metrics) ||
    !value.output_metrics.includes('SDT成员决策时长')
  ) {
    return undefined;
  }
  const request = sdtRequest(value);
  if (!request) {
    return reject();
  }
  if (
    same(value.output_dims, ['客户名称', '项目名称', '商务编号']) &&
    same(value.output_metrics, ['SDT成员决策时长'])
  ) {
    return projectResult(value, request, scenario);
  }
  if (
    same(value.output_dims, ['商务编号', '阶段名称']) &&
    same(value.output_metrics, ['SDT成员决策时长', 'SDT成员决策次数'])
  ) {
    return stageResult(value, request, scenario);
  }
  return reject();
}

interface SdtRequest {
  fixture: typeof september | typeof october;
  dims: unknown[];
  order: RecordValue;
}

function sdtRequest(value: RecordValue): SdtRequest | undefined {
  if (!record(value.filter) || !record(value.filter.time)) {
    return undefined;
  }
  const month = normalizeMonth(value.filter.time.start);
  const fixture = [september, october].find((candidate): boolean => candidate.month === month);
  if (!fixture) {
    return undefined;
  }
  if (
    'cascade' in value ||
    'pivot' in value ||
    value.filter.time.period !== 'month' ||
    normalizeMonth(value.filter.time.end) !== fixture.month ||
    !Array.isArray(value.filter.dims) ||
    !Array.isArray(value.filter.metrics) ||
    value.filter.metrics.length ||
    !record(value.order)
  ) {
    return undefined;
  }
  return { fixture, dims: value.filter.dims, order: value.order };
}

function projectResult(
  value: RecordValue,
  { fixture, dims, order }: SdtRequest,
  scenario: string,
): DqeSimItemResult {
  if (
    dims.length ||
    order.order_by_field !== 'SDT成员决策时长' ||
    !['asc', 'desc'].includes(String(order.type)) ||
    order.limit !== 5 ||
    'offset' in order
  ) {
    return reject();
  }
  const direction = order.type === 'asc' ? 1 : -1;
  let rows = [...fixture.projects]
    .sort((a, b): number => direction * (a['SDT成员决策时长'] - b['SDT成员决策时长']))
    .slice(0, 5);
  if (scenario === 'main-error') {
    return reject();
  }
  if (scenario === 'empty') {
    rows = [];
  }
  return sdtResult(value, rows);
}

function stageResult(
  value: RecordValue,
  { fixture, dims, order }: SdtRequest,
  scenario: string,
): DqeSimItemResult {
  const dim = dims[0];
  if (
    dims.length !== 1 ||
    !record(dim) ||
    dim.dim_name !== '商务编号' ||
    !Array.isArray(dim.dim_value_list) ||
    !dim.dim_value_list.length ||
    Object.keys(order).length
  ) {
    return reject();
  }
  const ids = dim.dim_value_list;
  if (
    !ids.every((id): boolean =>
      fixture.projects.some((project): boolean => project['商务编号'] === id),
    )
  ) {
    return reject();
  }
  const rows = fixture.stages.filter((row): boolean => ids.includes(row['商务编号']));
  if (scenario === 'detail-error') {
    return reject();
  }
  return sdtResult(value, rows);
}

function sdtResult(value: RecordValue, rows: RecordValue[]): DqeSimItemResult {
  return {
    code: 'SUCCESS',
    data: rows,
    total_count: rows.length,
    dqe: {
      columns: [
        ...(value.output_dims as string[]).map(
          (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
            id: caption,
            caption,
            data_type: 'STRING' as const,
            type: 'dimension' as const,
          }),
        ),
        ...(value.output_metrics as string[]).map(
          (caption): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
            id: caption,
            caption,
            data_type: 'NUMBER' as const,
            type: 'metric' as const,
          }),
        ),
      ],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  };
}
