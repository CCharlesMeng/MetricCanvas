import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { fixtureValue } from '../fixtures/required';
import { parsePage } from '@metriccanvas/page';
import {
  type Row,
  type QueryRowNormalizationWarning,
  type CellFallbacks,
  type DqeEffectiveQuery,
  resolvePeriodSelection,
  type Page,
  type DataSnapshot,
  type EffectiveQuery,
  type QueryDataSource,
} from '@metriccanvas/page/internal';
import { createPeriodAggregationPreview } from '../../../../apps/playground/fixtures/period-aggregation';
import { composeEffectiveQuery, executeQuery } from '../../src/query/effective-query';
import { initialFilterValues } from '../../src/query/filter-values';
import { createSourceProgram } from '../../src/source-program/session';
import { effectiveDqeItem } from '../../src/dqe/dqe';
import { evaluateTableView } from '../../src/table/table-view';

interface DecisionRows<T> {
  rows: Array<{ 'rep-office': string; 'decision-count': number; 'avg-decision-time': T }>;
  totalCount: number;
}

function setup(state = 'ready'): {
  page: Page;
  now: Date;
  values: ReturnType<typeof initialFilterValues>;
  preview: ReturnType<typeof createPeriodAggregationPreview>;
  query: () => EffectiveQuery;
} {
  const parsed = parsePage(
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/sdt-period-aggregation.json', 'utf8'),
    ),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const now = new Date('2026-11-07T04:00:00Z');
  const values = initialFilterValues(fixtureValue(page.filters), now);
  const preview = createPeriodAggregationPreview(state);
  const query = (): DqeEffectiveQuery =>
    composeEffectiveQuery(
      {
        page,
        dataSource: page.dataSources['rep-office-efficiency'] as QueryDataSource,
        filters: page.filters,
      },
      values,
      0,
      [],
      {},
    );
  return {
    page,
    now,
    values,
    preview,
    query,
  };
}
it('folds 12 calendar months by office with sum, arithmetic mean, zero and all-null values', async (): Promise<void> => {
  const test = setup();
  const saved = structuredClone(test.page);
  const result = await executeQuery(test.query(), test.preview.dataGateway, {});
  expect(result).toMatchObject({
    status: 'ready',
    totalCount: 3,
    rows: [
      { 'rep-office': '合成代表处甲', 'decision-count': 120, 'avg-decision-time': 6.5 },
      { 'rep-office': '合成代表处乙', 'decision-count': 60, 'avg-decision-time': 0 },
      { 'rep-office': '合成代表处丙', 'decision-count': null, 'avg-decision-time': null },
    ],
  });
  const items = test.preview.requests.map(effectiveDqeItem);
  expect(items).toHaveLength(12);
  expect(items[0]).toMatchObject({
    filter: { time: { period: 'month', start: '2025-12', end: '2025-12', is_aggregate: true } },
  });
  expect(items[11]).toMatchObject({ filter: { time: { start: '2026-11', end: '2026-11' } } });
  expect(
    test.preview.requests.every((query): boolean => !query.periodAggregation && !query.pagination),
  ).toBe(true);
  expect(test.page).toEqual(saved);
});
it('only activates for last12Months; month selection keeps one ordinary request and resets captured aggregation', async (): Promise<void> => {
  const test = setup();
  test.values.set('period', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'month', value: '2026-10' }, test.now),
  });
  const query = test.query();
  expect(query.periodAggregation).toBeUndefined();
  expect(await executeQuery(query, test.preview.dataGateway, {})).toMatchObject({
    status: 'ready',
    rows: [{ 'decision-count': 10, 'avg-decision-time': 10 }, {}, {}],
  });
  expect(test.preview.requests).toHaveLength(1);
});
it('averages existing monthly values without adding absent months or replacing nulls with zero', async (): Promise<void> => {
  const test = setup('missing');
  const result = await executeQuery(test.query(), test.preview.dataGateway, {});
  expect(
    result.status === 'ready' &&
      result.rows.find((row): boolean => row['rep-office'] === '合成代表处乙'),
  ).toMatchObject({ 'decision-count': 55, 'avg-decision-time': 0 });
  let month = 0;
  const gateway = {
    async fetchData(): Promise<DecisionRows<number | null>> {
      month++;
      return {
        rows: [
          { 'rep-office': '甲', 'decision-count': 0, 'avg-decision-time': month <= 2 ? 6 : null },
        ],
        totalCount: 1,
      };
    },
  };
  expect(await executeQuery(test.query(), gateway, {})).toMatchObject({
    rows: [{ 'decision-count': 0, 'avg-decision-time': 6 }],
  });
});
it.each(['error', 'truncated', 'duplicate'])(
  'refuses %s monthly inputs without publishing a partial annual result',
  async (state): Promise<void> => {
    const test = setup(state);
    expect(await executeQuery(test.query(), test.preview.dataGateway, {})).toMatchObject({
      status: 'error',
    });
  },
);
it('filters and sorts annual values before selecting a window', async (): Promise<void> => {
  const test = setup();
  const query = test.query();
  query.filterValues.push({ target: 'metricRange', metric: '商审审批人决策次数', from: 100 });
  query.sort = [{ queryField: '商审审批人决策次数', direction: 'desc' }];
  query.pagination = { offset: 0, limit: 1 };
  expect(await executeQuery(query, test.preview.dataGateway, {})).toMatchObject({
    status: 'ready',
    totalCount: 1,
    rows: [{ 'rep-office': '合成代表处甲', 'decision-count': 120 }],
  });
  expect(
    test.preview.requests.every(
      (request): boolean =>
        !request.filterValues.some((value): boolean => value.target === 'metricRange'),
    ),
  ).toBe(true);
});
it('shares the complete folded snapshot between table and chart, exports all groups and rejects stale seeds', async (): Promise<void> => {
  const test = setup();
  const program = createSourceProgram(test.page, {
    gateway: test.preview.dataGateway,
    now: test.now,
  });
  const snapshots = new Map<string, DataSnapshot>();
  try {
    for await (const update of program.read({
      roots: ['rep-office-efficiency'],
      conditions: test.values,
      seeds: new Map([
        [
          'rep-office-efficiency',
          { status: 'ready', rows: [{ 'rep-office': '旧数据' }], totalCount: 1 },
        ],
      ]),
    })) {
      snapshots.set(update.sourceId, update.snapshot);
      expect(update.initial).toBeUndefined();
    }
    const result = fixtureValue(snapshots.get('rep-office-efficiency'));
    expect(result).toMatchObject({ status: 'ready', totalCount: 3 });
    if (result.status !== 'ready') {
      throw Error('missing result');
    }
    const view = {
      pageIndex: 0,
      pageSize: 2,
      sort: [{ field: 'decision-count', direction: 'desc' as const }],
      predicates: [],
    };
    expect(evaluateTableView(result.rows, view).rows).toHaveLength(2);
    expect(evaluateTableView(result.rows, { ...view, pageIndex: 1 }).rows).toHaveLength(1);
    const candidates = await program.readColumnCandidates({
      sourceId: 'rep-office-efficiency',
      field: 'rep-office',
      conditions: test.values,
      view,
    });
    expect(candidates).toMatchObject({ kind: 'values', totalCount: 3 });
    for await (const update of program.read({
      roots: ['rep-office-efficiency'],
      conditions: test.values,
      purpose: 'complete',
    })) {
      expect(update.snapshot).toMatchObject({ status: 'ready', totalCount: 3 });
    }
    expect(test.preview.requests).toHaveLength(12);
  } finally {
    program.dispose();
  }
});
it('propagates cancellation without continuing the remaining monthly queries', async (): Promise<void> => {
  const test = setup();
  const controller = new AbortController();
  const fetchData = vi.fn(
    async (_query: EffectiveQuery): Promise<{ rows: never[]; totalCount: number }> => {
      controller.abort();
      return { rows: [], totalCount: 0 };
    },
  );
  const result = await executeQuery(test.query(), { fetchData }, {}, controller.signal);
  expect(result).toMatchObject({ status: 'error' });
  expect(fetchData).toHaveBeenCalledTimes(1);
});
it('rebuilds a captured annual query when the applied selection changes to month', async (): Promise<void> => {
  const test = setup();
  const program = createSourceProgram(test.page, {
    gateway: test.preview.dataGateway,
    now: test.now,
  });
  const captured = program.captureQueries(test.values, new Map(), new Map());
  test.values.set('period', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'month', value: '2026-10' }, test.now),
  });
  try {
    for await (const update of program.read({
      roots: ['rep-office-efficiency'],
      conditions: test.values,
      queries: captured,
    })) {
      expect(update.query?.periodAggregation).toBeUndefined();
      expect(update.snapshot).toMatchObject({
        status: 'ready',
        rows: [{ 'decision-count': 10 }, {}, {}],
      });
    }
    expect(test.preview.requests).toHaveLength(1);
  } finally {
    program.dispose();
  }
});
it('rejects monthly input beyond the complete-read budget', async (): Promise<void> => {
  const test = setup();
  const gateway = {
    async fetchData(): Promise<DecisionRows<number>> {
      return {
        rows: Array.from(
          { length: 10001 },
          (
            _,
            index,
          ): { 'rep-office': string; 'decision-count': number; 'avg-decision-time': number } => ({
            'rep-office': String(index),
            'decision-count': 1,
            'avg-decision-time': 1,
          }),
        ),
        totalCount: 10001,
      };
    },
  };
  expect(await executeQuery(test.query(), gateway, {})).toMatchObject({
    status: 'error',
    error: { message: expect.stringContaining('10000') },
  });
});
it('retains dimension exclusion through monthly requests and annual projection', async (): Promise<void> => {
  const test = setup();
  const query = test.query();
  query.filterValues.push({
    target: 'dimension',
    queryField: '代表处',
    values: ['合成代表处甲'],
    operator: '!=',
  });
  const gateway = {
    async fetchData(monthly: EffectiveQuery): Promise<{
      rows: Row[];
      totalCount: number;
      warnings?: QueryRowNormalizationWarning[];
      cellFallbacks?: CellFallbacks;
    }> {
      expect(monthly.filterValues).toContainEqual({
        target: 'dimension',
        queryField: '代表处',
        values: ['合成代表处甲'],
        operator: '!=',
      });
      const result = await test.preview.dataGateway.fetchData(monthly);
      const rows = result.rows.filter((row): boolean => row['rep-office'] !== '合成代表处甲');
      return { ...result, rows, totalCount: rows.length };
    },
  };
  expect(await executeQuery(query, gateway, {})).toMatchObject({
    status: 'ready',
    totalCount: 2,
    rows: [{ 'rep-office': '合成代表处乙' }, { 'rep-office': '合成代表处丙' }],
  });
});

it.each([
  { from: '2025-13', error: '月份编码无效' },
  { from: '2026-01', error: '必须覆盖十二个完整月份' },
  { from: undefined, error: '需要月粒度的已应用时间范围' },
])(
  'rejects invalid annual windows before sending requests ($error)',
  async ({ from, error }): Promise<void> => {
    const test = setup();
    const query = test.query();
    query.filterValues = from
      ? [{ target: 'time', period: 'month', value: { from, to: '2026-11' } }]
      : [];
    expect(await executeQuery(query, test.preview.dataGateway, {})).toMatchObject({
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: expect.stringContaining(error) },
    });
    expect(test.preview.requests).toHaveLength(0);
  },
);

it.each([
  { office: null, count: 2, error: '业务分组键缺失或无效' },
  { office: '甲', count: Number.MAX_VALUE, error: '数值溢出' },
  { office: '甲', count: '2', error: '度量不是有限数值' },
])(
  'discards invalid annual accumulators ($error)',
  async ({ office, count, error }): Promise<void> => {
    const row = { 'rep-office': office, 'decision-count': count, 'avg-decision-time': 1 };
    const fetchData = async (): Promise<{ rows: (typeof row)[] }> => ({ rows: [row] });
    expect(await executeQuery(setup().query(), { fetchData }, {})).toMatchObject({
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: expect.stringContaining(error) },
    });
  },
);

it('applies inclusive bounds, search and declared order to annual groups only', async (): Promise<void> => {
  const test = setup();
  const query = test.query();
  query.body.dsl_list[0].order = { order_by_field: '商审审批人决策次数', type: 'asc' };
  query.filterValues.push(
    { target: 'dimension', queryField: '代表处', values: ['合成代表处甲', '合成代表处乙'] },
    { target: 'metricRange', metric: '商审审批人决策次数', to: 120 },
  );
  query.search = { queryFields: ['代表处'], query: '合成' };
  expect(await executeQuery(query, test.preview.dataGateway, {})).toMatchObject({
    status: 'ready',
    totalCount: 2,
    rows: [{ 'decision-count': 60 }, { 'decision-count': 120 }],
  });
  for (const request of test.preview.requests) {
    expect(request.search).toBeUndefined();
    expect(request.body.dsl_list[0].order).toBeUndefined();
  }
});
