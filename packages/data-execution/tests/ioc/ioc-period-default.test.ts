import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { iocPage } from '../fixtures/ioc-page';
import { fixtureDocument, fixtureValue } from '../fixtures/required';
import { parsePage } from '@metriccanvas/page';
import {
  type DqeEffectiveQuery,
  resolvePeriodSelection,
  type Page,
  type JsonObject,
  type DqeRequestBody,
  isQueryDataSource,
  type PeriodSelection,
  type QueryDataSource,
} from '@metriccanvas/page/internal';
import { composeEffectiveQuery } from '../../src/query/effective-query';
import { effectiveDqeItem } from '../../src/dqe/dqe';
import { initialFilterValues, type FilterValue } from '../../src/query/filter-values';
import { createSourceProgram, defaultSourceView } from '../../src/source-program/session';
import { createPageDataExecutor } from '../../src/execute';

const now = new Date(2026, 9, 15);
const raw = iocPage(
  readFileSync('pages/capabilities/filters/filters-period-and-finalization.json', 'utf8'),
);
function quarterData(page: Page): QueryDataSource {
  const data = page.dataSources['quarter-query'];
  if (!isQueryDataSource(data)) {
    throw Error('缺少季度查询');
  }
  return data;
}
type Bindings = NonNullable<QueryDataSource['source']['query']['filterBindings']>;
function quarterBinding(bindings: Bindings): Extract<Bindings[string], { target: 'time' }> {
  const binding = bindings['qtr-statistics-period'];
  if (binding?.target !== 'time') {
    throw Error('缺少季度时间绑定');
  }
  return binding;
}
function quarterTime(body: DqeRequestBody | undefined): JsonObject {
  const filter = fixtureValue(body).dsl_list[0].filter;
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    throw Error('缺少查询条件');
  }
  const time = filter.time;
  if (!time || typeof time !== 'object' || Array.isArray(time)) {
    throw Error('缺少时间条件');
  }
  return time;
}
function document(): Page {
  const page = structuredClone(raw);
  const query = quarterData(page).source.query;
  const headerComp = structuredClone(page.sections[0].components[0]);
  const quarterSection = structuredClone(
    page.sections.find(
      (section: { id: string }): boolean => section.id === 'quarter-query-section',
    ),
  );
  page.schemaVersion = '6.95';
  const period = page.filters?.find(
    (filter: { id: string }): boolean => filter.id === 'qtr-statistics-period',
  );
  if (!quarterSection || headerComp.type !== 'iocHeader' || period?.type !== 'timeRange') {
    throw Error('缺少季度筛选或 IOC 页头');
  }
  period.precision = 'month';
  page.filters = [period];
  headerComp.props.filterIds = ['qtr-statistics-period'];
  delete quarterBinding(fixtureValue(query.filterBindings)).periodPolicy;
  quarterTime(query.body).period = 'month';
  page.dataSources = { 'quarter-query': page.dataSources['quarter-query'] };
  page.sections = [{ ...quarterSection, components: [headerComp, ...quarterSection.components] }];
  return page;
}
function load(input: unknown = document()): Page {
  const result = parsePage(input);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
function compose(
  page: Page,
  selection: PeriodSelection = { mode: 'quarter', value: '2026-Q3' },
): ReturnType<typeof composeEffectiveQuery> {
  const conditions = new Map<string, FilterValue>([
    [
      'qtr-statistics-period',
      { type: 'timeRange', ...resolvePeriodSelection(selection, now, 'month') },
    ],
  ]);
  return composeEffectiveQuery(
    {
      page,
      filters: page.filters,
      dataSource: quarterData(page),
      now,
    },
    conditions,
    0,
    [],
    {},
  );
}
it.each([
  [{ mode: 'quarter', value: '2026-Q3' }, 'quarter', '2026-Q3', '2026-Q3'],
  [{ mode: 'year', value: '2026' }, 'year', '2026', '2026'],
  [{ mode: 'month', value: '2026-09' }, 'month', '2026-09', '2026-09'],
  [{ mode: 'last12Months' }, 'month', '2025-11', '2026-10'],
] as const)(
  'defaults an IOC period to its selected grain: %j',
  (selection, period, start, end): void => {
    const page = load();
    const before = structuredClone(page);
    expect(effectiveDqeItem(compose(page, selection))).toMatchObject({
      filter: { time: { period, start, end, is_aggregate: true } },
    });
    expect(page).toEqual(before);
  },
);
it('supports legacy headers and filterControl declarations', (): void => {
  const input = document();
  const component = input.sections[0].components.shift();
  if (component?.type !== 'iocHeader') {
    throw Error('缺少 IOC 页头');
  }
  const header = component.props;
  input.iocHeader = header;
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'quarter' } },
  });
  delete input.iocHeader;
  delete header.filterIds;
  header.components = [
    { id: 'period-control', type: 'filterControl', props: { filterId: 'qtr-statistics-period' } },
  ];
  input.sections[0].components.unshift({
    id: 'header',
    type: 'iocHeader',
    layout: { span: 12 },
    props: header,
  });
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'quarter' } },
  });
});
it('accepts a minimal binding without a legacy period or precision declaration', (): void => {
  const input = document();
  const period = input.filters?.find((filter): boolean => filter.id === 'qtr-statistics-period');
  if (period?.type !== 'timeRange') {
    throw Error('缺少季度筛选');
  }
  delete period.precision;
  delete quarterTime(quarterData(input).source.query.body).period;
  const page = load(input);
  const conditions = initialFilterValues(fixtureValue(page.filters), now);
  const query = composeEffectiveQuery(
    {
      page,
      filters: page.filters,
      dataSource: quarterData(page),
      now,
    },
    conditions,
    0,
    [],
    {},
  );
  expect(effectiveDqeItem(query)).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3', is_aggregate: true } },
  });
});
it.each(['start', 'end', 'param', 'window'])(
  'rejects competing raw time ownership: %s',
  (field): void => {
    const input = document();
    quarterTime(quarterData(input).source.query.body)[field] = '2026-07';
    expect(parsePage(input).ok).toBe(false);
  },
);
it('defaults each selected query branch independently of explicit fixed branches', (): void => {
  const input = document();
  const query = quarterData(input).source.query;
  fixtureValue(input.filters).push({
    id: 'route',
    type: 'dimension',
    dimension: 'route',
    label: '口径',
    selection: { mode: 'single', required: true },
    default: ['auto'],
    options: [
      { value: 'auto', label: '自动' },
      { value: 'fixed', label: '逐月' },
    ],
  });
  const auto = {
    body: fixtureValue(query.body),
    filterBindings: fixtureValue(query.filterBindings),
  };
  const fixed = structuredClone(auto);
  quarterBinding(fixed.filterBindings).periodPolicy = { kind: 'fixed', period: 'month' };
  delete quarterTime(fixed.body).period;
  delete query.body;
  delete query.filterBindings;
  query.queryModes = { filterId: 'route', cases: { auto, fixed } };
  const page = load(input);
  const conditions = initialFilterValues(fixtureValue(page.filters), now);
  const composeBranch = (): JsonObject =>
    effectiveDqeItem(
      composeEffectiveQuery(
        {
          page,
          filters: page.filters,
          dataSource: quarterData(page),
          now,
        },
        conditions,
        0,
        [],
        {},
      ),
    );
  expect(composeBranch()).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
  });
  conditions.set('route', { type: 'dimension', dimension: 'route', values: ['fixed'] });
  expect(composeBranch()).toMatchObject({
    filter: { time: { period: 'month', start: '2026-07', end: '2026-09' } },
  });
});
it('keeps explicit fixed and supported-period policies authoritative', (): void => {
  const input = document();
  const binding = quarterBinding(fixtureValue(quarterData(input).source.query.filterBindings));
  delete quarterTime(quarterData(input).source.query.body).period;
  binding.periodPolicy = { kind: 'fixed', period: 'month' };
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'month', start: '2026-07', end: '2026-09' } },
  });
  binding.periodPolicy = { kind: 'selection', supportedPeriods: ['month'] };
  expect((): DqeEffectiveQuery => compose(load(input))).toThrow('不支持');
});
it('preserves comparison and field-based range bindings', (): void => {
  const input = document();
  const binding = quarterBinding(fixtureValue(quarterData(input).source.query.filterBindings));
  binding.periodComparison = { kind: 'previousYear' };
  quarterData(input).source.resultScope = 'complete';
  input.schemaVersion = '6.95';
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'month', start: '2025-07', end: '2025-09' } },
  });
  delete binding.periodComparison;
  binding.queryField = '签约日期';
  binding.valueFormat = 'iso';
  expect(compose(load(input)).filterValues).toEqual([
    {
      target: 'time',
      queryField: '签约日期',
      valueFormat: 'iso',
      value: { from: '2026-07', to: '2026-09' },
    },
  ]);
});
it('uses the selected grain independently of IOC Header placement', (): void => {
  const input = document();
  const header = input.sections[0].components[0];
  if (header.type !== 'iocHeader') {
    throw Error('缺少 IOC 页头');
  }
  delete header.props.filterIds;
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
  });
  input.sections[0].components.shift();
  expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
  });
});
it.each(['6.79', '6.90', '6.95'])(
  'uses quarter for an unchanged %s legacy toolbar binding',
  (schemaVersion): void => {
    const input = document();
    input.schemaVersion = schemaVersion;
    input.sections[0].components.shift();
    input.dashboardToolbar = { variant: 'compact' };
    const before = structuredClone(input);
    expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
      filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3', is_aggregate: true } },
    });
    expect(input).toEqual(before);
  },
);
it('applies the default when a caller supplies declarations without a full page', (): void => {
  const page = load();
  const conditions = initialFilterValues(fixtureValue(page.filters), now);
  const query = composeEffectiveQuery(
    {
      filters: page.filters,
      dataSource: quarterData(page),
      now,
    },
    conditions,
    0,
    [],
    {},
  );
  expect(effectiveDqeItem(query)).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
  });
});
it.each([
  ['iso', '2026-07-01', '2026-09-30'],
  ['compact', '20260701', '20260930'],
  ['datetime', '2026-07-01 00:00:00', '2026-09-30 23:59:59'],
] as const)(
  'preserves custom %s field inputs on a legacy toolbar',
  (valueFormat, from, to): void => {
    const input = document();
    input.sections[0].components.shift();
    input.dashboardToolbar = { variant: 'compact' };
    const binding = quarterBinding(fixtureValue(quarterData(input).source.query.filterBindings));
    binding.queryField = '账期';
    binding.valueFormat = valueFormat;
    expect(effectiveDqeItem(compose(load(input)))).toMatchObject({
      filter: {
        time: { period: 'month', is_aggregate: true },
        dims: [
          { dim_name: '账期', operator: '>=', dim_value_list: [from] },
          { dim_name: '账期', operator: '<=', dim_value_list: [to] },
        ],
      },
    });
  },
);
it('keeps object queries on their explicit date field and range encoding', (): void => {
  const input = fixtureDocument(
    readFileSync('packages/page/fixtures/contract-valid/object-query-page.json', 'utf8'),
  );
  input.schemaVersion = '6.95';
  const period = fixtureValue(input.filters)[0];
  if (period.type !== 'timeRange') {
    throw Error('缺少期间筛选');
  }
  period.display = 'period';
  period.default = { mode: 'quarter', value: '2026-Q3' };
  input.sections[0].components.unshift({
    id: 'header',
    type: 'iocHeader',
    layout: { span: 12 },
    props: { identity: { title: '对象时间' }, filterIds: ['period'] },
  });
  const page = load(input);
  const conditions = initialFilterValues(fixtureValue(page.filters), now);
  const query = composeEffectiveQuery(
    { page, filters: page.filters, dataSource: page.dataSources.approvals as QueryDataSource, now },
    conditions,
    0,
    [],
    {},
  );
  expect(query.filterValues).toEqual([
    {
      target: 'time',
      queryField: '特价审批通过时间',
      valueFormat: 'datetime',
      value: { from: '2026-07-01', to: '2026-09-30' },
    },
  ]);
  expect(effectiveDqeItem(query)).toMatchObject({
    filter: {
      fields: [
        { field_name: '特价审批通过时间', value_list: ['2026-07-01 00:00:00'], operator: '>=' },
        { field_name: '特价审批通过时间', value_list: ['2026-09-30 23:59:59'], operator: '<=' },
      ],
    },
  });
});
it('rejects missing applied selections before encoding a default period query', (): void => {
  const page = load();
  expect(
    (): DqeEffectiveQuery =>
      composeEffectiveQuery(
        {
          page,
          filters: page.filters,
          dataSource: quarterData(page),
          now,
        },
        new Map(),
        0,
        [],
        {},
      ),
  ).toThrow('已应用的期间选择');
});
it('does not reuse old monthly initials or captured predicates for screen and complete reads', async (): Promise<void> => {
  const input = document();
  const source = quarterData(input).source;
  source.initial = {
    capturedAt: '2026-09-30T00:00:00Z',
    rows: [{ 区域: '旧月度数据', Tokens消耗量: 3 }],
    totalCount: 1,
  };
  const page = load(input);
  const queries: unknown[] = [];
  const program = createSourceProgram(page, {
    now,
    gateway: {
      async fetchData(
        query,
      ): Promise<{ rows: Array<{ region: string; amount: number }>; totalCount: number }> {
        queries.push(effectiveDqeItem(query));
        return { rows: [{ region: '新季度数据', amount: 30 }], totalCount: 1 };
      },
    },
  });
  const conditions = initialFilterValues(fixtureValue(page.filters), now);
  const captured = compose(page, { mode: 'month', value: '2026-09' });
  try {
    expect(
      program.initialSnapshots({ roots: ['quarter-query'], conditions }).get('quarter-query'),
    ).toEqual({ status: 'loading' });
    for (const purpose of ['screen', 'complete'] as const) {
      const updates = [];
      for await (const update of program.read({
        roots: ['quarter-query'],
        conditions,
        purpose,
        useInitial: true,
        seeds: new Map([
          [
            'quarter-query',
            { status: 'ready', rows: [{ region: '旧月度数据', amount: 3 }], totalCount: 1 },
          ],
        ]),
        queries: new Map([['quarter-query', captured]]),
        freshness: 'refresh',
      })) {
        updates.push(update);
      }
      expect(updates.at(-1)?.snapshot).toMatchObject({
        status: 'ready',
        rows: [{ region: '新季度数据', amount: 30 }],
      });
    }
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query).toMatchObject({
        filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
      });
    }
  } finally {
    program.dispose();
  }
});
it('uses the same selected grain for remote column candidates', async (): Promise<void> => {
  const page = load();
  const queries: unknown[] = [];
  const program = createSourceProgram(page, {
    now,
    gateway: {
      async fetchData(): Promise<never> {
        throw Error('Expected a DISTINCT candidate request');
      },
      async fetchColumnCandidates(request): Promise<{
        kind: 'values';
        candidates: Array<{ value: string; label: string }>;
        totalCount: number;
      }> {
        queries.push(effectiveDqeItem(request.query));
        return {
          kind: 'values',
          candidates: [{ value: '合成地区', label: '合成地区' }],
          totalCount: 1,
        };
      },
    },
  });
  try {
    expect(
      await program.readColumnCandidates({
        sourceId: 'quarter-query',
        field: 'region',
        conditions: initialFilterValues(fixtureValue(page.filters), now),
        view: defaultSourceView(page, 'quarter-query'),
      }),
    ).toMatchObject({ kind: 'values', totalCount: 1 });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatchObject({
      filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
    });
  } finally {
    program.dispose();
  }
});
it('removes unproven old initials from one-shot output when the new period query fails', async (): Promise<void> => {
  const input = document();
  input.sections[0].components.shift();
  input.dashboardToolbar = { variant: 'compact' };
  const before = structuredClone(input);
  const queries: unknown[] = [];
  const source = quarterData(input).source;
  source.initial = {
    capturedAt: '2026-09-30T00:00:00Z',
    rows: [{ 区域: '旧月度数据', Tokens消耗量: 3 }],
    totalCount: 1,
  };
  const output = await createPageDataExecutor({
    now,
    gateway: {
      async fetchData(query): Promise<never> {
        queries.push(effectiveDqeItem(query));
        throw Object.assign(Error('Synthetic unsupported quarter'), { code: 'DQE_QUERY_REJECTED' });
      },
    },
  }).execute(input);
  expect(queries).toHaveLength(1);
  expect(queries[0]).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3' } },
  });
  expect(output.dataSources['quarter-query'].source).not.toHaveProperty('initial');
  expect(fixtureValue(source.initial).rows[0]['区域']).toBe('旧月度数据');
  expect(output.sections).toEqual(before.sections);
});
