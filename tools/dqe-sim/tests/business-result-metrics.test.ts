import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDqeGateway } from '../../../packages/data-execution/src/dqe/dqe';
import {
  createSourceProgram,
  initialFilterValues,
} from '../../../packages/data-execution/src/runtime';
import { parsePage } from '../../../packages/page/src/index';
import type {
  DataSnapshot,
  FieldValue,
  JsonObject,
  JsonValue,
  Row,
} from '../../../packages/page/src/internal';
import { resolvePeriodSelection } from '../../../packages/page/src/internal';
import businessResultMetrics2Fixture from '../../../pages/business/dashboard/ioc-archive/business-result-metrics-2.json';
import { executeDqeItem } from '../src/execute';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../src/server';

const raw = structuredClone(businessResultMetrics2Fixture);
const parsed = parsePage(raw);
if (!parsed.ok) {
  throw Error(JSON.stringify(parsed.errors));
}
const page = parsed.page;
const server = createDqeSimServer({ logger: false });
let endpoint = '';
beforeAll(async (): Promise<void> => {
  await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw Error('address');
  }
  endpoint = `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`;
});
afterAll(async (): Promise<void> => {
  await new Promise<void>((resolve): typeof server => server.close((): void => resolve()));
});

interface Setup {
  program: ReturnType<typeof createSourceProgram>;
  conditions: ReturnType<typeof initialFilterValues>;
  requests: JsonObject[];
  read: (roots: string[]) => Promise<void>;
  rows: (id: string) => Row[];
}

function setup(): Setup {
  const requests: JsonObject[] = [];
  const gateway = createDqeGateway({
    endpoint,
    fetchImpl: async (url, init): Promise<Response> => {
      requests.push(...JSON.parse(String(init?.body)).dsl_list);
      const response = await fetch(url, init);
      expect(response.headers.get('x-request-id')).toMatch(/^dqe-sim-/);
      return response;
    },
  });
  const now = new Date('2026-11-05T04:00:00Z');
  const conditions = initialFilterValues(page.filters ?? [], now);
  const program = createSourceProgram(page, { gateway, now });
  const snapshots = new Map<string, DataSnapshot>();
  async function read(roots: string[]): Promise<void> {
    for await (const update of program.read({ roots, conditions, useInitial: false })) {
      snapshots.set(update.sourceId, update.snapshot);
    }
  }
  function rows(id: string): Row[] {
    const snapshot = snapshots.get(id);
    if (snapshot?.status !== 'ready') {
      throw Error(JSON.stringify({ id, snapshot }));
    }
    return snapshot.rows;
  }
  return {
    program,
    conditions,
    requests,
    read,
    rows,
  };
}

it('uses actual HTTP and page computations for positive, negative and zero YoY, plus independent summaries', async (): Promise<void> => {
  const test = setup();
  try {
    await test.read(Object.keys(page.dataSources));
    expect(test.rows('region-dept-metrics')).toHaveLength(3);
    expect(test.rows('rep-office-metrics')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          'rep-office-name': '北京代表处',
          'net-discount-rate': 25,
          'net-discount-yoy': 2,
        }),
        expect.objectContaining({
          'rep-office-name': '天津代表处',
          'net-discount-rate': 35,
          'net-discount-yoy': -3,
        }),
        expect.objectContaining({ 'rep-office-name': '上海代表处', 'net-discount-yoy': 0 }),
        expect.objectContaining({ 'rep-office-name': '杭州代表处', 'net-discount-yoy': 5 }),
      ]),
    );
    expect(test.rows('region-dept-summary')).toEqual([
      expect.objectContaining({ 'net-discount-rate': 30 }),
    ]);
    expect(test.rows('rep-office-summary')).toEqual(test.rows('region-dept-summary'));
    expect(test.rows('region-dept-summary-comparison')[0]['net-discount-yoy']).toBeCloseTo(11 / 12);
    expect(test.rows('rep-office-summary-comparison')[0]['net-discount-yoy']).toBeCloseTo(11 / 12);
    for (const id of [
      'region-dept-commercial-summary',
      'region-dept-contract-summary',
      'rep-office-commercial-summary',
      'rep-office-contract-summary',
    ]) {
      expect(test.rows(id)).toHaveLength(1);
    }
    expect(test.rows('net-discount-trend')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          'rep-office': '北京代表处',
          'net-discount-yoy': 2,
          'net-discount-mom': 3,
        }),
      ]),
    );
    const summaries = test.requests.filter(
      (item): boolean => JSON.stringify(item.output_dims) === '[]',
    );
    // Identical global queries from both tables share the same HTTP request.
    expect(summaries).toHaveLength(5);
    for (const query of summaries) {
      expect(query.order).toEqual({});
      expect((query.filter as JsonObject).time).toMatchObject({ is_aggregate: true });
    }
    const historical = test.requests.filter((item): boolean =>
      JSON.stringify(item).includes('2025-11'),
    );
    expect(historical).toHaveLength(4);
  } finally {
    test.program.dispose();
  }
});

it('keeps department summaries global and narrows office summaries to the selected department', async (): Promise<void> => {
  const test = setup();
  try {
    const roots = [
      'region-dept-summary',
      'rep-office-parent-summary',
      'region-dept-summary-comparison',
      'rep-office-parent-summary-comparison',
      'rep-office-parent-commercial-summary',
      'rep-office-parent-contract-summary',
      'rep-office-metrics',
    ];
    await test.read(['region-dept-summary', 'region-dept-summary-comparison']);
    test.conditions.set('region', {
      type: 'dimension',
      dimension: 'region-dept-code',
      level: 'region-dept',
      values: ['CN-NORTH'],
    });
    await test.read(roots);
    expect(test.rows('region-dept-summary')[0]['net-discount-rate']).toBe(30);
    expect(test.rows('rep-office-parent-summary')[0]['net-discount-rate']).toBe(32.5);
    expect(test.rows('rep-office-parent-summary-comparison')[0]['net-discount-yoy']).toBe(-1.75);
    expect(test.rows('region-dept-summary-comparison')[0]['net-discount-yoy']).toBeCloseTo(11 / 12);
    expect(test.rows('rep-office-metrics')).toHaveLength(2);
    test.conditions.set('region', {
      type: 'dimension',
      dimension: 'rep-office-code',
      level: 'office',
      values: ['BJ-01'],
    });
    await test.read(roots);
    expect(test.rows('rep-office-metrics')).toEqual([
      expect.objectContaining({ 'rep-office-name': '北京代表处', 'net-discount-yoy': 2 }),
    ]);
  } finally {
    test.program.dispose();
  }
});

function regionSummaryQuery(): JsonObject {
  const item: { filter: { time: JsonObject } } = structuredClone(
    raw.dataSources['region-dept-summary'].source.query.body.dsl_list[0],
  );
  item.filter.time = { ...item.filter.time, start: '2026-11', end: '2026-11' };
  return item;
}

it('sorts and deduplicates business cloud candidates before paging through the match count', (): void => {
  const item = {
    output_dims: ['云服务'],
    output_metrics: [],
    filter: { time: { period: 'month', start: '2026-11', end: '2026-11' }, dims: [], metrics: [] },
    order: { order_by_field: '云服务', type: 'asc', offset: 0, limit: 10 },
  };
  const first = executeDqeItem(item);
  const second = executeDqeItem({ ...item, order: { ...item.order, offset: 10 } });
  expect(first).toMatchObject({ code: 'SUCCESS', total_count: 45, dqe: { offset: 0, limit: 10 } });
  expect(second).toMatchObject({
    code: 'SUCCESS',
    total_count: 45,
    dqe: { offset: 10, limit: 10 },
  });
  expect(first.data).toHaveLength(10);
  expect(second.data).toHaveLength(10);
  expect(second.data[0]).toEqual({ 云服务: '模拟云服务 11' });
  expect(
    executeDqeItem({
      ...item,
      filter: {
        ...item.filter,
        dims: [
          { dim_name: '地区部', dim_value_list: ['CN-NORTH'] },
          { dim_name: '云服务', dim_value_list: ['25'], operator: 'contains' },
        ],
      },
    }),
  ).toMatchObject({ code: 'SUCCESS', total_count: 1, data: [{ 云服务: '模拟云服务 25' }] });
});

it('rejects unsupported predicates even after an empty match and refuses windowed summaries', (): void => {
  const main = regionSummaryQuery();
  expect(executeDqeItem({ ...main, order: { limit: 1, offset: 0 } }).code).toBe(
    'DQE_SIM_UNSUPPORTED_QUERY',
  );
  const unsupported = {
    ...main,
    filter: {
      ...(main.filter as JsonObject),
      dims: [
        { dim_name: 'region_dept_code', dim_value_list: ['none'] },
        { dim_name: '未知维度', dim_value_list: ['x'] },
      ],
    },
  };
  expect(executeDqeItem(unsupported).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  const missing = {
    ...main,
    filter: {
      ...(main.filter as JsonObject),
      dims: [{ dim_name: 'region_dept_code', dim_value_list: ['none'] }],
    },
  };
  expect(executeDqeItem(missing)).toMatchObject({ code: 'SUCCESS', data: [], total_count: 0 });
  expect(executeDqeItem({ ...main, output_metrics: ['未知指标'] }).code).toBe(
    'DQE_SIM_UNSUPPORTED_QUERY',
  );
  expect(
    executeDqeItem({
      ...main,
      filter: {
        ...(main.filter as JsonObject),
        time: { period: 'month', start: '2027-01', end: '2027-01' },
      },
    }).code,
  ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
});

it('queries the selected parent department grain independently for all office pinned slots and periods', async (): Promise<void> => {
  const test = setup();
  try {
    test.conditions.set('region', {
      type: 'dimension',
      dimension: 'region-dept-code',
      level: 'region-dept',
      values: ['CN-NORTH'],
    });
    const roots = [
      'rep-office-parent-summary',
      'rep-office-parent-commercial-summary',
      'rep-office-parent-contract-summary',
      'rep-office-parent-summary-comparison',
    ];
    await test.read(roots);
    const businessRequests = test.requests.filter(
      (item): boolean => (item.output_metrics as string[]).length > 0,
    );
    expect(businessRequests).toHaveLength(5);
    expect(
      test.requests.some(
        (item): boolean => JSON.stringify(item.output_dims) === '["region-dept-code"]',
      ),
    ).toBe(true);
    for (const item of businessRequests) {
      expect(item.output_dims).toEqual(['地区部']);
      expect((item.filter as JsonObject).dims).toContainEqual(
        expect.objectContaining({ dim_name: 'region_dept_code', dim_value_list: ['CN-NORTH'] }),
      );
    }
    expect(test.rows('rep-office-parent-summary')).toHaveLength(1);
    expect(test.rows('rep-office-parent-summary-comparison')[0]['net-discount-yoy']).toBe(-1.75);
    const count = test.requests.length;
    test.conditions.set('mtime', {
      type: 'timeRange',
      ...resolvePeriodSelection(
        { mode: 'month', value: '2026-10' },
        new Date('2026-11-05T04:00:00Z'),
        'month',
      ),
    });
    await test.read(roots);
    expect(
      test.requests
        .slice(count)
        .filter((item): boolean => (item.output_metrics as string[]).length > 0),
    ).toHaveLength(5);
    expect(
      test.requests.slice(count).map((item): JsonValue => (item.filter as JsonObject).time),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ start: '2026-10', end: '2026-10' }),
        expect.objectContaining({ start: '2025-10', end: '2025-10' }),
      ]),
    );
  } finally {
    test.program.dispose();
  }
});

it('normalizes the supplied intranet ratio scales once while keeping already scaled closure percentages', async (): Promise<void> => {
  // Only the metric values and response envelope from the supplied receipts are retained.
  const actual = {
    框架执行率: 0.9445598678212055,
    '净商务折扣（原价）': 0.2445943839588495,
    重大高风险合同率: 0.0012738853503184713,
    云计算BU禁止条款风险合同率: 0,
  };
  const gateway = createDqeGateway({
    endpoint: 'https://intranet.invalid/execute',
    fetchImpl: async (_url, init): Promise<Response> => {
      const items = JSON.parse(String(init?.body)).dsl_list as JsonObject[];
      const results = items.map(
        (
          item,
        ): {
          code: string;
          data: Array<Record<string, number>>;
          total_count: number;
          update_date: null;
        } => {
          const filter = item.filter as JsonObject;
          const time = filter.time as JsonObject;
          const dims = filter.dims as JsonObject[];
          const contract = dims.some(
            (dim): boolean => JSON.stringify(dim.dim_value_list) === '["合同"]',
          );
          const metrics = item.output_metrics as string[];
          const closureRate = contract ? 105.88235294117648 : 148.38709677419354;
          const data = metrics.includes('决策闭环任务总体闭环率(投标-商务-合同)')
            ? { '决策闭环任务总体闭环率(投标-商务-合同)': closureRate }
            : Object.fromEntries(
                metrics.map((metric): [string, number] => [
                  metric,
                  String(time.start).startsWith('2025')
                    ? 0.2
                    : actual[metric as keyof typeof actual],
                ]),
              );
          return { code: 'SUCCESS', data: [data], total_count: 1, update_date: null };
        },
      );
      return Response.json({ retCode: 'CBC.0000', retDesc: null, results });
    },
  });
  const now = new Date('2026-11-05T04:00:00Z');
  const conditions = initialFilterValues(page.filters ?? [], now);
  conditions.set('mtime', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now, 'month'),
  });
  const program = createSourceProgram(page, { gateway, now });
  const snapshots = new Map<string, DataSnapshot>();
  try {
    for await (const update of program.read({
      roots: [
        'region-dept-summary',
        'region-dept-summary-comparison',
        'region-dept-commercial-summary',
        'region-dept-contract-summary',
      ],
      conditions,
      useInitial: false,
    })) {
      snapshots.set(update.sourceId, update.snapshot);
    }
    function value(id: string, field: string): FieldValue {
      const snapshot = snapshots.get(id);
      if (snapshot?.status !== 'ready') {
        throw Error(JSON.stringify(snapshot));
      }
      return snapshot.rows[0][field];
    }
    expect(value('region-dept-summary', 'net-discount-rate')).toBeCloseTo(24.45943839588495);
    expect(value('region-dept-summary', 'framework-execution-rate')).toBeCloseTo(94.45598678212055);
    expect(value('region-dept-summary', 'major-contract-sign-rate')).toBeCloseTo(
      0.12738853503184713,
    );
    expect(value('region-dept-summary', 'forbidden-clause-sign-rate')).toBe(0);
    expect(value('region-dept-commercial-summary', 'commercial-closure-rate')).toBeCloseTo(
      148.38709677419354,
    );
    expect(value('region-dept-contract-summary', 'contract-closure-rate')).toBeCloseTo(
      105.88235294117648,
    );
    // The 0.2 prior-year ratio is synthetic; current values above are from the receipt.
    expect(value('region-dept-summary-comparison', 'net-discount-yoy')).toBeCloseTo(
      4.45943839588495,
    );
  } finally {
    program.dispose();
  }
});

it('returns signed October changes and a single discount benchmark for the Europe preview', (): void => {
  const currentMetric = '净商务折扣（原价）';
  const changeMetric = `${currentMetric}月变化`;
  const filter = {
    time: { period: 'month', start: '2026-10', end: '2026-10' },
    dims: [{ dim_name: 'geo_pc_code', dim_value_list: ['R05'] }],
    metrics: [],
  };

  expect(
    executeDqeItem({
      output_dims: ['代表处'],
      output_metrics: [changeMetric],
      order: {},
      filter: { ...filter, time: { ...filter.time, is_aggregate: true } },
    }),
  ).toMatchObject({
    code: 'SUCCESS',
    data: [
      { 代表处: '德国', [changeMetric]: -3 },
      { 代表处: '法国', [changeMetric]: 0 },
      { 代表处: '英国', [changeMetric]: 3 },
    ],
  });
  expect(
    executeDqeItem({
      output_dims: [],
      output_metrics: [currentMetric],
      order: {},
      filter,
    }),
  ).toMatchObject({ code: 'SUCCESS', data: [{ [currentMetric]: expect.closeTo(0.273333) }] });
});

it('pages descending cloud candidates with the auxiliary net payment measure', (): void => {
  const item = {
    output_dims: ['云服务'],
    output_metrics: ['净付费金额'],
    filter: {
      time: { period: 'month', start: '2026-10', end: '2026-10' },
      dims: [{ dim_name: 'geo_pc_code', dim_value_list: ['R99'] }],
      metrics: [],
    },
    order: { order_by_field: '云服务', type: 'desc', offset: 0, limit: 20 },
  };
  const first = executeDqeItem(item);
  const next = executeDqeItem({ ...item, order: { ...item.order, offset: 20 } });
  expect(first).toMatchObject({ code: 'SUCCESS', total_count: 40, dqe: { offset: 0, limit: 20 } });
  expect(next).toMatchObject({ code: 'SUCCESS', total_count: 40, dqe: { offset: 20, limit: 20 } });
  expect(first.data).toHaveLength(20);
  expect(next.data).toHaveLength(20);
  expect(first.data[0]).toEqual({ 云服务: '模拟云服务 40', 净付费金额: 100 });
  expect(next.data[0]).toEqual({ 云服务: '模拟云服务 20', 净付费金额: 100 });
});
