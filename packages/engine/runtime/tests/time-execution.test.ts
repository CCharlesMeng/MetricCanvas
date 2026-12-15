import { type ComputationContext, applyComputation } from '@metriccanvas/data-execution/runtime';
import { type Page, parsePage } from '@metriccanvas/page';
import {
  type DisplaySnapshot,
  type FieldValue,
  type ComputeOperator,
  type DataRow,
  type TimeFillOperator,
  type DisplayInputsSnapshot,
  resolvePeriodSelection,
  type FilterDeclaration,
  type DataSnapshot,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import {
  createFilterState,
  initialFilterValues,
  parseFilterSearch,
  type FilterValue,
} from '../src/filter-state';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { readFileSync } from 'node:fs';
import { effectiveDqeItem } from '@metriccanvas/data-execution/dqe';
import {
  type ExecutionBootstrap,
  createFilterState as __m_createFilterState_2,
  initializePageParams,
  orchestrate as __m_orchestrate_2,
  pageParamSearch,
  resolvePageParams,
} from '../src';
import { prepareExecution, type ExecutionRequest } from '../src/execution';
import { type FixtureBatch, requiredFixture } from './required-fixture';

describe('time-computation', (): void => {
  const context: ComputationContext = { currentYear: 2026, modes: new Map(), ranges: new Map() };
  const fill: TimeFillOperator = {
    op: 'timeFill',
    timeField: 'month',
    granularity: 'month',
    format: 'compact',
    range: { from: '202501', to: '202503' },
    measures: ['amount'],
  };
  const run = (op: ComputeOperator, rows: DataRow[], ctx = context): DataRow[] =>
    applyComputation([op], rows, new Map(), ctx);

  describe('IOC F3 日历与有限字段模式', (): void => {
    it('乱序按日历补齐，缺月为null，负值与0保留，输入不变', (): void => {
      const rows = [
        { month: '202503', amount: -20 },
        { month: '202501', amount: 0 },
      ];
      expect(run(fill, rows)).toEqual([
        { month: '202501', amount: 0 },
        { month: '202502', amount: null },
        { month: '202503', amount: -20 },
      ]);
      expect(rows[0].month).toBe('202503');
    });
    it('T-55 按固定系统2026年补12月，只有2025输入时本年全空', (): void => {
      const op: TimeFillOperator = { ...fill, range: { currentYearOffset: 0 } };
      const rows = run(op, [{ month: '202501', amount: 80 }]);
      expect(rows).toHaveLength(12);
      expect(rows[0]).toEqual({ month: '202601', amount: null });
      expect(rows.every((row): boolean => row.amount === null)).toBe(true);
      expect(run(op, [{ month: '202601', amount: 100 }])[0].amount).toBe(100);
      expect(
        run({ ...op, range: { currentYearOffset: -1 } }, [{ month: '202501', amount: 80 }])[0]
          .amount,
      ).toBe(80);
    });
    it('闰日与跨年按日历补齐，不用日期字符串相加', (): void => {
      const op: TimeFillOperator = {
        ...fill,
        granularity: 'day',
        range: { from: '20240228', to: '20240301' },
      };
      expect(run(op, []).map((r): FieldValue => r.month)).toEqual(['20240228', '20240229', '20240301']);
      expect(
        run({ ...op, format: 'iso', range: { from: '2025-12-31', to: '2026-01-01' } }, []).map(
          (r): FieldValue => r.month,
        ),
      ).toEqual(['2025-12-31', '2026-01-01']);
    });
    it('拒绝重复月、非法日历和反向窗口', (): void => {
      expect((): DataRow[] =>
        run(fill, [
          { month: '202501', amount: 1 },
          { month: '202501', amount: 2 },
        ]),
      ).toThrow('重复');
      expect((): DataRow[] =>
        run({ ...fill, granularity: 'day', range: { from: '20250229', to: '20250301' } }, []),
      ).toThrow('非法');
      expect((): DataRow[] => run({ ...fill, range: { from: '202503', to: '202501' } }, [])).toThrow('有序');
    });
    it('组合分组逐组补齐，空组不造业务维度值', (): void => {
      expect(
        run({ ...fill, groupBy: ['customer'] }, [
          { customer: 'A', month: '202501', amount: 1 },
          { customer: 'B', month: '202503', amount: 2 },
        ]),
      ).toHaveLength(6);
      expect(run({ ...fill, groupBy: ['customer'] }, [])).toEqual([]);
    });
    it('明确筛选窗口与系统当前年互不替代', (): void => {
      const ctx = {
        ...context,
        ranges: new Map([['period', { from: '2025-01-01', to: '2025-03-31' }]]),
      };
      expect(run({ ...fill, range: { filter: 'period' } }, [], ctx).map((r): FieldValue => r.month)).toEqual([
        '202501',
        '202502',
        '202503',
      ]);
      expect((): DataRow[] => run({ ...fill, range: { filter: 'period' } }, [])).toThrow('缺少');
    });
    it('近7日与近30日的字段选择不回退，未知或多选模式报错', (): void => {
      const op: ComputeOperator = {
        op: 'selectField',
        filter: 'mode',
        cases: { seven_day: 'seven', thirty_day: 'thirty' },
        defaultMode: 'seven_day',
        output: 'previous',
      };
      expect(run(op, [{ seven: 120, thirty: 100 }])[0].previous).toBe(120);
      const ctx = { ...context, modes: new Map([['mode', ['thirty_day']]]) };
      expect(run(op, [{ seven: 120, thirty: 100 }], ctx)[0].previous).toBe(100);
      expect(run(op, [{ thirty: 100 }])[0].previous).toBeNull();
      expect((): DataRow[] => run(op, [], { ...context, modes: new Map([['mode', ['unknown']]]) })).toThrow(
        '闭集',
      );
      expect((): DataRow[] =>
        run(op, [], { ...context, modes: new Map([['mode', ['seven_day', 'thirty_day']]]) }),
      ).toThrow('单选');
    });
    it('inline 模式切换经过正式快照链，不发起查询，比较值和比率同批变化', (): void => {
      const page: Page = {
        schemaVersion: '6.12',
        id: 'mode',
        filters: [{ id: 'mode', type: 'dimension', dimension: 'mode' }],
        dataSources: {
          data: {
            fields: Object.fromEntries(
              ['current', 'seven', 'thirty', 'previous', 'gap', 'rate'].map(
                (id): [string, { type: 'number'; role: 'measure' }] => [
                  id,
                  { type: 'number', role: 'measure' },
                ],
              ),
            ),
            source: { type: 'inline', rows: [{ current: 150, seven: 120, thirty: 100 }] },
            compute: [
              {
                op: 'selectField',
                filter: 'mode',
                cases: { seven_day: 'seven', thirty_day: 'thirty' },
                defaultMode: 'seven_day',
                output: 'previous',
              },
              { op: 'delta', minuend: 'current', subtrahend: 'previous', output: 'gap' },
              {
                op: 'ratio',
                numerator: 'gap',
                denominator: 'previous',
                output: 'rate',
                onZeroDenominator: 'null',
                scale: 100,
              },
            ],
          },
        },
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'table',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'data' },
                props: { columns: [{ field: 'rate' }] },
              },
            ],
          },
        ],
      };
      const filters = createFilterState(new Map());
      let state: PageDataSnapshots = new Map();
      const stop = orchestrate(
        page,
        {
          async fetchData(): Promise<never> {
            throw Error('不应请求');
          },
        },
        filters,
      ).subscribe((next): PageDataSnapshots => (state = next));
      expect(state.get('data')).toMatchObject({
        status: 'ready',
        rows: [{ previous: 120, rate: 25 }],
      });
      filters.write('mode', { type: 'dimension', dimension: 'mode', values: ['thirty_day'] });
      expect(state.get('data')).toMatchObject({
        status: 'ready',
        rows: [{ previous: 100, rate: 50 }],
      });
      stop();
    });
  });
});

describe('time-coordinator', (): void => {
  const load = (name = 'time-modes'): Page => {
    const p = parsePage(
      JSON.parse(
        readFileSync(
          `packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-${name}-demo.json`,
          'utf8',
        ),
      ),
    );
    if (!p.ok) {
      throw Error(JSON.stringify(p));
    }
    return p.page;
  };
  it('serializes mode/from/to atomically, validates ISO weeks and prevents readonly writes', (): void => {
    const page = load();
    const state = createFilterState(initialFilterValues(page.filters ?? []), page.filters);
    let events = 0;
    state.subscribe((): number => events++);
    expect(
      state.commit({
        type: 'set',
        filterId: 'period',
        value: { type: 'timeRange', mode: 'isoWeek', from: '2026-10-06', to: '2026-10-12' },
      }).ok,
    ).toBe(false);
    expect(events).toBe(1);
    expect(
      state.commit({
        type: 'set',
        filterId: 'period',
        value: { type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' },
      }).ok,
    ).toBe(true);
    expect(events).toBe(2);
    expect(state.toURL()).toBe('period.mode=month&period.from=2026-01&period.to=2026-03');
    expect(parseFilterSearch(state.toURL(), requiredFixture(page.filters, 'page filters'))).toEqual(
      new Map([['period', { type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' }]]),
    );
    const readonly = createFilterState(
      initialFilterValues(page.filters ?? []),
      page.filters,
      new Map(),
      { readOnly: (): true => true },
    );
    expect(
      readonly.commit({
        type: 'set',
        filterId: 'period',
        value: { type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' },
      }).ok,
    ).toBe(false);
  });
  it('blocks missing trusted initial values and initializes once without rejecting other pending required fields', (): void => {
    const page = load('availability');
    const loading: DisplayInputsSnapshot = {
      permissions: {},
      values: {},
      permissionRevision: 'u1',
      timeZone: 'Asia/Shanghai',
      periods: { sales: { status: 'loading' } },
    };
    let snapshot = loading;
    const state = createFilterState(
      initialFilterValues(page.filters ?? [], new Date(), snapshot),
      page.filters,
      new Map(),
      { displayInputs: (): DisplaySnapshot => snapshot },
    );
    expect([...state.blocked()]).toContain('month');
    snapshot = {
      ...loading,
      periods: {
        sales: {
          status: 'ready',
          granularity: 'month',
          latest: '2026-10',
          latestComplete: '2026-09',
        },
      },
    };
    expect(
      state.commit({
        type: 'initialize',
        values: initialFilterValues(page.filters ?? [], new Date(), snapshot),
      }).ok,
    ).toBe(true);
    expect([...state.blocked()]).toEqual([]);
  });
  it('refreshes only the fact-bound source and aborts old reads when facts change without a selection change', async (): Promise<void> => {
    const page = load('availability');
    let snapshot: DisplayInputsSnapshot = {
      permissions: {},
      values: {},
      permissionRevision: 'u1',
      timeZone: 'Asia/Shanghai',
      periods: {
        sales: {
          status: 'ready',
          granularity: 'month',
          latest: '2026-10',
          latestComplete: '2026-09',
        },
      },
    };
    const fetchData = vi.fn(async (..._args: unknown[]): Promise<FixtureBatch<never>> => ({ rows: [], totalCount: 0 }));
    const state = createFilterState(
      initialFilterValues(page.filters ?? [], new Date(), snapshot),
      page.filters,
      new Map(),
      { displayInputs: (): DisplaySnapshot => snapshot },
    );
    const stream = orchestrate(page, { fetchData }, state, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => snapshot,
      filterRevision: (): number => state.revision,
    });
    const stop = stream.subscribe((): void => {});
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    expect(fetchData).toHaveBeenCalledTimes(2);
    snapshot = {
      ...snapshot,
      periods: {
        sales: {
          status: 'ready',
          granularity: 'month',
          latest: '2026-09',
          latestComplete: '2026-08',
        },
      },
    };
    state.refreshContext();
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    expect(fetchData).toHaveBeenCalledTimes(3);
    expect(fetchData.mock.calls.at(-1)?.[1]).toMatchObject({ dataSourceIds: ['bound'] });
    stop();
  });
  it('the public orchestrate path initializes availability without an external filter state', async (): Promise<void> => {
    const page = load('availability');
    const snapshot: DisplayInputsSnapshot = {
      permissions: {},
      values: {},
      permissionRevision: 'u1',
      timeZone: 'Asia/Shanghai',
      periods: {
        sales: {
          status: 'ready',
          granularity: 'month',
          latest: '2026-10',
          latestComplete: '2026-09',
        },
      },
    };
    const fetchData = vi.fn(async (..._args: unknown[]): Promise<FixtureBatch<never>> => ({ rows: [], totalCount: 0 }));
    const stream = orchestrate(page, { fetchData }, undefined, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => snapshot,
      now: new Date(2026, 9, 19),
    });
    const stop = stream.subscribe((): void => {});
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    expect(fetchData).toHaveBeenCalledTimes(2);
    expect(
      fetchData.mock.calls.find((args): boolean =>
        (args[1] as { dataSourceIds: string[] }).dataSourceIds.includes('bound'),
      )?.[0],
    ).toMatchObject({
      filterValues: [{ target: 'dimension', queryField: 'sales_month', values: ['2026-09'] }],
    });
    stop();
  });
});

describe('time-filter-default-boundary', (): void => {
  const point = (value: string): { type: 'timePoint'; granularity: 'month'; value: string } => ({
    type: 'timePoint' as const,
    granularity: 'month' as const,
    value,
  });
  const declarations: FilterDeclaration[] = [
    {
      id: 'month',
      type: 'timePoint',
      granularity: 'month',
      required: true,
      default: '2026-05',
    },
    {
      id: 'range',
      type: 'timeRange',
      precision: 'date',
      required: true,
      default: { from: '2026-05-01', to: '2026-05-15' },
    },
    { id: 'datetime', type: 'timeRange', precision: 'datetime', default: 'today' },
    {
      id: 'period',
      type: 'timeRange',
      display: 'period',
      precision: 'date',
      default: { mode: 'month' },
    },
  ];
  beforeEach((): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 15, 12, 30));
  });
  afterEach((): typeof vi => vi.useRealTimers());
  it('omitted disableFuture rejects future point, date and datetime writes without publishing or querying', (): void => {
    const state = createFilterState(initialFilterValues(declarations), declarations);
    let pushes = 0;
    state.subscribe((): number => pushes++);
    state.write('month', point('2026-06'));
    state.writeMany([
      ['range', { type: 'timeRange', from: '2026-05-01', to: '2026-05-16' }],
      ['datetime', { type: 'timeRange', from: '2026-05-15T00:00', to: '2026-05-15T12:31' }],
    ]);
    expect(pushes).toBe(1);
    state.write('range', { type: 'timeRange', from: '2026-05-01', to: '2026-05-15' });
    expect(pushes).toBe(1);
    state.write('datetime', {
      type: 'timeRange',
      from: '2026-05-15T00:00',
      to: '2026-05-15T12:29',
    });
    expect(pushes).toBe(2);
  });
  it('future URL values fall back to valid required values and cannot remain in shareable state', (): void => {
    const state = createFilterState(initialFilterValues(declarations), declarations);
    const query = 'month=2027-01&range.from=2026-05-01&range.to=2027-01-01&period=quarter:2026-Q3';
    expect(parseFilterSearch(query, declarations).size).toBe(0);
    state.fromURL(query, declarations);
    expect(state.toURL()).toContain('month=2026-05');
    expect(state.toURL()).toContain('range.to=2026-05-15');
    expect(state.toURL()).not.toContain('2027');
  });
  it('current natural year and quarter remain complete; later periods are rejected', (): void => {
    const state = createFilterState(initialFilterValues(declarations), declarations);
    let current: Extract<FilterValue, { type: 'timeRange' }> | undefined;
    state.subscribe((v): void => {
      const value = v.get('period');
      current = value?.type === 'timeRange' ? value : undefined;
    });
    for (const selection of [
      { mode: 'year', value: '2026' },
      { mode: 'quarter', value: '2026-Q2' },
    ] as const) {
      const resolved = resolvePeriodSelection(selection, new Date());
      state.write('period', { type: 'timeRange', ...resolved });
      expect(current).toMatchObject(resolved);
    }
    const before = structuredClone(current);
    for (const selection of [
      { mode: 'year', value: '2027' },
      { mode: 'quarter', value: '2026-Q3' },
      { mode: 'month', value: '2026-06' },
    ] as const) {
      state.write('period', {
        type: 'timeRange',
        ...resolvePeriodSelection(selection, new Date()),
      });
      expect(current).toEqual(before);
    }
    expect(current?.to).toBe('2026-06-30');
  });
  it('initial values and supplied execution state fail closed; month rollover admits the new month', (): void => {
    expect((): Map<string, FilterValue> =>
      initialFilterValues([
        { id: 'range', type: 'timeRange', default: { from: '2026-05-01', to: '2026-05-16' } },
      ]),
    ).toThrow('不得晚于');
    expect((): Map<string, FilterValue> =>
      initialFilterValues([
        { id: 'month', type: 'timePoint', granularity: 'month', default: '2026-06' },
      ]),
    ).toThrow('不得晚于');
    expect(
      (): ReturnType<typeof createFilterState> =>
        createFilterState(new Map([['month', point('2026-06')]]), declarations),
    ).toThrow('初值');
    const state = createFilterState(initialFilterValues(declarations), declarations);
    vi.setSystemTime(new Date(2026, 5, 1));
    state.write('month', point('2026-06'));
    expect(state.toURL()).toContain('month=2026-06');
  });
  it('an explicit timePoint exception keeps its existing false semantics and still respects min', (): void => {
    const allowed: FilterDeclaration[] = [
      {
        id: 'point',
        type: 'timePoint',
        granularity: 'month',
        disableFuture: false,
        min: '2020-06',
        default: '2027-01',
      },
    ];
    const state = createFilterState(initialFilterValues(allowed), allowed);
    state.write('point', point('2019-01'));
    expect(state.toURL()).toBe('point=2027-01');
  });

  it('month presets retain month encoding at the inclusive current-month boundary', (): void => {
    expect(
      initialFilterValues([
        { id: 'month-range', type: 'timeRange', precision: 'month', default: 'today' },
      ]).get('month-range'),
    ).toEqual({ type: 'timeRange', from: '2026-05', to: '2026-05' });
  });
});

describe('time-param-initialization', (): void => {
  const createFilterState = __m_createFilterState_2;
  const orchestrate = __m_orchestrate_2;
  type FlowDocument =
    typeof import('../../../page/fixtures/compat/flow-analysis-report-params.json');
  type FlowFixture = FlowDocument & {
    dataSources: { 'flow-kpis': { source: { initial?: { capturedAt: string; rows: never[] } } } };
  };

  const document = (): FlowFixture =>
    JSON.parse(
      readFileSync('packages/page/fixtures/compat/flow-analysis-report-params.json', 'utf8'),
    );
  function parse(raw: unknown): Page {
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  it('月份与代表处进入12个数据源，等价查询复用；跨年、空结果均不回退，模板不变', async (): Promise<void> => {
    const raw = document();
    const before = JSON.stringify(raw);
    const parsed = parse(raw);
    for (const [month, previous, rollingStart, yearStart, queryCount] of [
      ['2026-03', '2026-02', '2025-04', '2026-01', 12],
      ['2027-01', '2026-12', '2026-02', '2027-01', 12],
      ['2099-12', '2099-11', '2099-01', '2099-01', 10],
    ] as const) {
      const inputs = resolvePageParams(
        `?report-month=${month}&representative-office=上海代表处`,
        parsed.params ?? [],
      );
      expect(inputs.missing).toEqual([]);
      const loaded = initializePageParams(parsed, inputs.values);
      const queries: EffectiveQuery[] = [];
      let snapshots: ReadonlyMap<string, DataSnapshot> = new Map();
      const stream = orchestrate(
        loaded,
        {
          fetchData: async (query): Promise<FixtureBatch<never>> => {
            queries.push(query);
            return { rows: [], totalCount: 0 };
          },
        },
        createFilterState(),
      );
      const dispose = stream.subscribe((value): void => {
        snapshots = value;
      });
      try {
        await vi.waitFor((): void => expect(queries).toHaveLength(queryCount));
        await vi.waitFor((): void =>
          expect(
            [...snapshots.values()].every(
              (s): s is Extract<typeof s, { status: 'empty' }> => s.status === 'empty',
            ),
          ).toBe(true),
        );
        const items = queries.map(effectiveDqeItem);
        const times = items
          .map(
            (item): { time: { start: string; end: string } } =>
              item.filter as { time: { start: string; end: string } },
          )
          .map((f): { start: string; end: string } => f.time);
        expect(
          times.filter((t): boolean => t.start === month && t.end === month).length,
        ).toBeGreaterThanOrEqual(7);
        expect(
          times.filter(
            (t): boolean => t.start === `${month.slice(0, 4)}-01` && t.end === `${month.slice(0, 4)}-12`,
          ).length,
        ).toBeGreaterThanOrEqual(2);
        for (const [id, start, end] of [
          ['flow-previous-month', previous, previous],
          ['flow-last-12-months', rollingStart, month],
          ['flow-year-to-date', yearStart, month],
        ]) {
          const source = loaded.dataSources[id].source;
          if (source.type !== 'query') {
            throw new Error('expected query');
          }
          expect(requiredFixture(source.query.body, 'query body').dsl_list[0].filter).toMatchObject(
            { time: { start, end } },
          );
          expect(times).toContainEqual(expect.objectContaining({ start, end }));
        }
        for (const item of items) {
          expect(item.filter).toMatchObject({
            dims: [{ dim_name: '代表处', dim_value_list: ['上海代表处'] }],
          });
        }
      } finally {
        dispose();
      }
    }
    expect(JSON.stringify(raw)).toBe(before);
  });

  it('缺省使用保存值；显式非法时间不改用默认值；日期URL可往返', (): void => {
    const declarations = parse(document()).params ?? [];
    expect(resolvePageParams('', declarations).values.get('report-month')).toEqual({
      start: '2026-02',
      end: '2026-02',
    });
    expect(
      resolvePageParams('report-month=2026-03', declarations).values.get('report-month'),
    ).toEqual({ start: '2026-03', end: '2026-03' });
    expect(pageParamSearch(new Map([['report-month', { start: '2026-01', end: '2026-06' }]]))).toBe(
      'report-month=2026-01..2026-06',
    );
    for (const value of [
      '202602',
      '2026-13',
      '',
      '2026-06..2026-01',
      '2026-01..2026-03..2026-06',
      '2026-02&report-month=2026-03',
    ]) {
      const result = resolvePageParams(`report-month=${value}`, declarations);
      expect(result.missing).toContain('report-month');
      expect(result.values.has('report-month')).toBe(false);
    }
    // 窗口派生要求基准是单点;未填值模板没有起止可判,因此留到取值代入时才报。
    const spread = resolvePageParams('report-month=2026-01..2026-06', declarations);
    expect(spread.missing).toEqual([]);
    expect((): Page => initializePageParams(parse(document()), spread.values)).toThrow(/单点/);
    const date = [{ id: 'as-of', type: 'time', granularity: 'date', required: true }] as const;
    const values = new Map([['as-of', '2024-02-29']]);
    expect(resolvePageParams(pageParamSearch(values), date).values).toEqual(values);
    expect(resolvePageParams('as-of=2023-02-29', date).missing).toEqual(['as-of']);
  });

  it('时间实例不消费无法证明对应月份的内嵌旧行；标题同步使用实际参数', (): void => {
    const raw = document();
    raw.dataSources['flow-kpis'].source.initial = { capturedAt: '2026-02-28T00:00:00Z', rows: [] };
    const page = parse(raw);
    const values = resolvePageParams('report-month=2027-01', page.params ?? []).values;
    const loaded = initializePageParams(page, values);
    const source = loaded.dataSources['flow-kpis'].source;
    expect('initial' in source).toBe(false);
    expect(raw.dataSources['flow-kpis'].source.initial).toBeDefined();
    const displayed = parsePage(raw, { textValues: { values } });
    expect(displayed.ok).toBe(true);
    if (displayed.ok) {
      expect(JSON.stringify(displayed.page.sections)).toContain('2027-01');
    }
  });
});

describe('time-point-min-execution', (): void => {
  it('执行回执也必须遵守页面时间点下限，不能绕过输入控件', (): void => {
    const document = JSON.parse(
      readFileSync(
        new URL('../../../page/fixtures/contract-valid/time-point-min-page.json', import.meta.url),
        'utf8',
      ),
    );
    const request: ExecutionRequest = {
      target: {
        kind: 'draft',
        ref: { pageId: document.id, revisionId: 'r1', resourceId: 'metadata' },
      },
      operationId: 'month-min-check',
      explicitInputs: {},
    };
    const response = {
      status: 'success',
      target: request.target,
      operationId: request.operationId,
      executionId: 'execution',
      conditionKey: 'conditions',
      document,
      appliedInputs: {},
      dataSources: {},
      filterValues: {
        'report-month': { type: 'timePoint', granularity: 'month', value: '2020-05' },
        'report-date': { type: 'timePoint', granularity: 'date', value: '2020-06-15' },
      },
    };
    expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow(
      expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
    );
    response.filterValues['report-month'].value = '2020-06';
    expect(prepareExecution(request, response).filters.get('report-month')).toMatchObject({
      value: '2020-06',
    });
    response.filterValues['report-date'].value = '2020-06-14';
    expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow(
      expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
    );
  });
});

describe('time-point-no-future', (): void => {
  type TimePointFixture = Omit<
    typeof import('../../../page/fixtures/contract-valid/time-point-no-future.json'),
    'filters'
  > & { filters: Extract<FilterDeclaration, { type: 'timePoint' }>[] };

  const page = (): TimePointFixture =>
    JSON.parse(
      readFileSync(
        new URL('../../../page/fixtures/contract-valid/time-point-no-future.json', import.meta.url),
        'utf8',
      ),
    );
  const point = (value: string): { type: 'timePoint'; granularity: 'month'; value: string } => ({
    type: 'timePoint' as const,
    granularity: 'month' as const,
    value,
  });
  beforeEach((): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15, 12));
  });
  afterEach((): typeof vi => vi.useRealTimers());

  it('未来写入、批量写入及URL不能更新已应用月份，合法历史月份可用', (): void => {
    const declarations: FilterDeclaration[] = page().filters;
    const state = createFilterState(initialFilterValues(declarations), declarations);
    let values = initialFilterValues(declarations);
    state.subscribe((next): Map<string, FilterValue> => (values = new Map(next)));
    state.write('report-month', point('2026-11'));
    expect(values.get('report-month')).toEqual(point('2026-10'));
    state.writeMany([['report-month', point('2027-01')]]);
    state.fromURL('report-month=2026-11', declarations);
    expect(values.get('report-month')).toEqual(point('2026-10'));
    expect(parseFilterSearch('report-month=2026-11', declarations).size).toBe(0);
    state.write('report-month', point('2026-09'));
    expect(values.get('report-month')).toEqual(point('2026-09'));
  });

  it('外部初值不能越界，跨月后新月份可正常写入', (): void => {
    const declarations = page().filters;
    expect((): ReturnType<typeof createFilterState> =>
      createFilterState(new Map([['report-month', point('2026-11')]]), declarations),
    ).toThrow('初值');
    const state = createFilterState(initialFilterValues(declarations), declarations);
    let current: unknown;
    state.subscribe((values): FilterValue | undefined => (current = values.get('report-month')));
    vi.setSystemTime(new Date(2026, 10, 1));
    state.write('report-month', point('2026-11'));
    expect(current).toEqual(point('2026-11'));
  });
});
