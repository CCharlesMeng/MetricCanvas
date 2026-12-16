import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyComputation } from '@metriccanvas/data-execution/runtime';
import {
  type FieldValue,
  type ComputeOperator,
  type DataRow,
  type RatioScale,
  type JoinAggregateOperator,
  type QueryDataSource,
  type Row,
} from '@metriccanvas/page/internal';
import { type Page, parsePage } from '@metriccanvas/page';
import { createFilterState } from '../src/filter-state';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type DataGateway, type DataGatewayResult } from '../src/ports';
import { requiredFixture } from './required-fixture';

type QueryField = QueryDataSource['fields'][string];

describe('compute', (): void => {
  describe('ratio:分母为零的语义必须显式声明', (): void => {
    const rows: DataRow[] = [
      { done: 100, plan: 150 },
      { done: 3, plan: 0 },
      { done: 5, plan: null },
      { done: null, plan: 10 },
    ];

    it('onZeroDenominator=null 时分母为零或缺失取空', (): void => {
      const operator: ComputeOperator = {
        op: 'ratio',
        numerator: 'done',
        denominator: 'plan',
        output: 'rate',
        onZeroDenominator: 'null',
      };

      expect(applyComputation([operator], rows).map((row): FieldValue => row.rate)).toEqual([
        100 / 150,
        null,
        null,
        null,
      ]);
    });

    it('onZeroDenominator=zero 时分母为零或缺失取零，分子缺失仍取空', (): void => {
      const operator: ComputeOperator = {
        op: 'ratio',
        numerator: 'done',
        denominator: 'plan',
        output: 'rate',
        onZeroDenominator: 'zero',
      };

      expect(applyComputation([operator], rows).map((row): FieldValue => row.rate)).toEqual([
        100 / 150,
        0,
        0,
        null,
      ]);
    });
  });

  describe('ratio.scale:输出刻度只作用于算出来的商', (): void => {
    const rows: DataRow[] = [
      { done: 100, plan: 150 },
      { done: 3, plan: 0 },
      { done: 5, plan: null },
      { done: null, plan: 10 },
    ];

    /** 未声明刻度时 `scale` 真的不在文档里,不是显式的 undefined。 */
    const ratioOp = (onZeroDenominator: 'null' | 'zero', scale?: RatioScale): ComputeOperator =>
      scale === undefined
        ? {
            op: 'ratio',
            numerator: 'done',
            denominator: 'plan',
            output: 'rate',
            onZeroDenominator,
          }
        : {
            op: 'ratio',
            numerator: 'done',
            denominator: 'plan',
            output: 'rate',
            onZeroDenominator,
            scale,
          };

    const rates = (operator: ComputeOperator): FieldValue[] =>
      applyComputation([operator], rows).map((row): FieldValue => row.rate);

    it('声明 scale: 100 时逐值是未声明时的 100 倍', (): void => {
      for (const onZeroDenominator of ['null', 'zero'] as const) {
        const unscaled = rates(ratioOp(onZeroDenominator));
        expect(rates(ratioOp(onZeroDenominator, 100))).toEqual(
          unscaled.map((value): FieldValue => (typeof value === 'number' ? value * 100 : value)),
        );
      }

      expect(rates(ratioOp('null', 100))[0]).toBe((100 / 150) * 100);
    });

    it('未声明 scale 时逐值与引入该参数前一致', (): void => {
      expect(rates(ratioOp('null'))).toEqual([100 / 150, null, null, null]);
      expect(rates(ratioOp('zero'))).toEqual([100 / 150, 0, 0, null]);
    });

    it('分母为零或缺失的两种语义在声明刻度后仍分别取空与取零', (): void => {
      expect(rates(ratioOp('null', 100)).slice(1, 3)).toEqual([null, null]);
      expect(rates(ratioOp('zero', 100)).slice(1, 3)).toEqual([0, 0]);
    });

    it('分子缺失一律取空,与刻度无关', (): void => {
      expect(rates(ratioOp('null', 100))[3]).toBeNull();
      expect(rates(ratioOp('zero', 100))[3]).toBeNull();
      expect(rates(ratioOp('null'))[3]).toBeNull();
      expect(rates(ratioOp('zero'))[3]).toBeNull();
    });
  });

  describe('delta', (): void => {
    it('两个字段引用的差；任一为空取空', (): void => {
      const operator: ComputeOperator = {
        op: 'delta',
        minuend: 'current',
        subtrahend: 'last',
        output: 'mom',
      };

      expect(
        applyComputation(
          [operator],
          [
            { current: 350, last: 320 },
            { current: 350, last: null },
            { current: null, last: 320 },
          ],
        ).map((row): FieldValue => row.mom),
      ).toEqual([30, null, null]);
    });
  });

  describe('groupSubtotal', (): void => {
    const rows: DataRow[] = [
      { type: '类型A', sub: '子类1', jan: 100, feb: null },
      { type: '类型B', sub: '子类3', jan: 5, feb: 5 },
      { type: '类型A', sub: '子类2', jan: 200, feb: 50 },
    ];
    const operator: ComputeOperator = {
      op: 'groupSubtotal',
      groupBy: 'type',
      measures: ['jan', 'feb'],
      rowKind: { field: 'kind', value: 'subtotal' },
      labelSuffix: '合计',
    };

    it('每组明细原序保留，其后追加一行小计', (): void => {
      const result = applyComputation([operator], rows);

      expect(result.map((row): FieldValue[] => [row.type, row.sub, row.kind])).toEqual([
        ['类型A', '子类1', null],
        ['类型A', '子类2', null],
        ['类型A合计', null, 'subtotal'],
        ['类型B', '子类3', null],
        ['类型B合计', null, 'subtotal'],
      ]);
    });

    it('空值视为 0 参与累加；整组无数值时取空', (): void => {
      const result = applyComputation([operator], rows);
      expect(result[2]).toMatchObject({ jan: 300, feb: 50 });
      expect(
        applyComputation([operator], [{ type: 'A', sub: null, jan: null, feb: null }])[1],
      ).toMatchObject({ jan: null, feb: null });
    });

    it('空行集不产出小计行', (): void => {
      expect(applyComputation([operator], [])).toEqual([]);
    });
  });

  describe('grandTotal', (): void => {
    const subtotal: ComputeOperator = {
      op: 'groupSubtotal',
      groupBy: 'type',
      measures: ['jan'],
      rowKind: { field: 'kind', value: 'subtotal' },
      labelSuffix: '合计',
    };
    const total: ComputeOperator = {
      op: 'grandTotal',
      measures: ['jan'],
      rowKind: { field: 'kind', value: 'total' },
      label: { field: 'type', value: '合计' },
    };

    it('只累加明细行，不把小计行计第二遍', (): void => {
      const result = applyComputation(
        [subtotal, total],
        [
          { type: '类型A', jan: 100 },
          { type: '类型A', jan: 200 },
          { type: '类型B', jan: 50 },
        ],
      );

      expect(result.map((row): FieldValue[] => [row.type, row.jan, row.kind])).toEqual([
        ['类型A', 100, null],
        ['类型A', 200, null],
        ['类型A合计', 300, 'subtotal'],
        ['类型B', 50, null],
        ['类型B合计', 50, 'subtotal'],
        ['合计', 350, 'total'],
      ]);
    });

    it('空行集不产出合计行', (): void => {
      expect(applyComputation([total], [])).toEqual([]);
    });
  });

  describe('pivot', (): void => {
    const operator: ComputeOperator = {
      op: 'pivot',
      categoryField: 'activity',
      valueField: 'count',
      columns: [
        { output: 'high-level-visit', categories: ['高层拜访'] },
        { output: 'workshop-exchange', categories: ['专题交流', '技术交流'] },
        { output: 'summit-meeting', categories: ['高层峰会'] },
      ],
    };

    it('缺省把整个行集折成一行，未命中的目标列取空', (): void => {
      expect(
        applyComputation(
          [operator],
          [
            { activity: '高层拜访', count: 5 },
            { activity: '技术交流', count: 2 },
          ],
        ),
      ).toEqual([{ 'high-level-visit': 5, 'workshop-exchange': 2, 'summit-meeting': null }]);
    });

    it('有序类别取第一个命中的：专题交流优先于技术交流', (): void => {
      expect(
        applyComputation(
          [operator],
          [
            { activity: '技术交流', count: 2 },
            { activity: '专题交流', count: 9 },
          ],
        )[0],
      ).toMatchObject({ 'workshop-exchange': 9 });
    });

    it('声明分组键时按键分组，产出行只含分组键与目标列', (): void => {
      const keyed: ComputeOperator = { ...operator, keyFields: ['party'] };
      expect(
        applyComputation(
          [keyed],
          [
            { party: 'P1', activity: '高层拜访', count: 5 },
            { party: 'P2', activity: '高层峰会', count: 1 },
          ],
        ),
      ).toEqual([
        { party: 'P1', 'high-level-visit': 5, 'workshop-exchange': null, 'summit-meeting': null },
        { party: 'P2', 'high-level-visit': null, 'workshop-exchange': null, 'summit-meeting': 1 },
      ]);
    });

    it('空行集原样返回', (): void => {
      expect(applyComputation([operator], [])).toEqual([]);
    });
  });

  describe('算子按声明顺序作用', (): void => {
    it('后一个算子看到前一个算子的产出', (): void => {
      const result = applyComputation(
        [
          { op: 'delta', minuend: 'current', subtrahend: 'last', output: 'gap' },
          {
            op: 'ratio',
            numerator: 'gap',
            denominator: 'last',
            output: 'rate',
            onZeroDenominator: 'null',
          },
        ],
        [{ current: 120, last: 100 }],
      );

      expect(result[0]).toMatchObject({ gap: 20, rate: 0.2 });
    });

    it('不修改输入行集', (): void => {
      const rows: DataRow[] = [{ current: 120, last: 100 }];
      applyComputation(
        [{ op: 'delta', minuend: 'current', subtrahend: 'last', output: 'gap' }],
        rows,
      );
      expect(rows[0]).toEqual({ current: 120, last: 100 });
    });
  });

  describe('IOC F1 已确认的缺失与数值边界', (): void => {
    it('T-11/T-31：缺上期不当零，明确零才参与减法', (): void => {
      expect(
        applyComputation(
          [{ op: 'delta', minuend: 'current', subtrahend: 'last', output: 'delta' }],
          [
            { current: 100, last: null },
            { current: 100 },
            { current: 100, last: 0 },
            { current: 100, last: 80 },
          ],
        ).map((row): FieldValue => row.delta),
      ).toEqual([null, null, 100, 20]);
    });

    it('负数保留；有效输入计算溢出不向展示传递 Infinity', (): void => {
      const ratio: ComputeOperator = {
        op: 'ratio',
        numerator: 'a',
        denominator: 'b',
        output: 'rate',
        onZeroDenominator: 'null',
      };
      expect(
        applyComputation(
          [ratio],
          [
            { a: -1200, b: 100 },
            { a: 1e308, b: 1e-308 },
          ],
        ).map((r): FieldValue => r.rate),
      ).toEqual([-12, null]);
      expect(
        applyComputation(
          [{ op: 'delta', minuend: 'a', subtrahend: 'b', output: 'gap' }],
          [{ a: 1e308, b: -1e308 }],
        )[0].gap,
      ).toBeNull();
    });
  });

  describe('6.12 字段合计与 CAGR', (): void => {
    it('合计保留真实0/负数，全空为null，部分缺失按消费者声明', (): void => {
      const rows: DataRow[] = [
        { a: 8000, b: 2000 },
        { a: null, b: null },
        { a: -1200, b: 0 },
        { a: 100 },
      ];
      const op: ComputeOperator = {
        op: 'sumFields',
        fields: ['a', 'b'],
        output: 'total',
        onMissing: 'null',
      };
      expect(applyComputation([op], rows).map((r): FieldValue => r.total)).toEqual([10000, null, -1200, null]);
      expect(applyComputation([{ ...op, onMissing: 'ignore' }], rows).map((r): FieldValue => r.total)).toEqual([
        10000,
        null,
        -1200,
        100,
      ]);
    });
    it('CAGR 用显式期数字段，零基期/非正期数/缺失不输出 Infinity', (): void => {
      const op: ComputeOperator = {
        op: 'cagr',
        beginning: 'begin',
        ending: 'end',
        periods: 'n',
        output: 'rate',
        scale: 100,
      };
      const result = applyComputation(
        [op],
        [
          { begin: 100, end: 200, n: 6 },
          { begin: 0, end: 200, n: 6 },
          { begin: 100, end: 200, n: 0 },
          { begin: 100, end: 0, n: 6 },
          { begin: 100, n: 6 },
        ],
      );
      expect(result[0].rate).toBeCloseTo(12.2462, 4);
      expect(result.slice(1).map((r): FieldValue => r.rate)).toEqual([null, null, -100, null]);
    });
  });

  describe('折叠汇总的显式全空策略', (): void => {
    const operators: ComputeOperator[] = [
      {
        op: 'groupSubtotal',
        groupBy: 'group',
        measures: ['amount'],
        rowKind: { field: 'kind', value: 'subtotal' },
      },
      {
        op: 'grandTotal',
        measures: ['amount'],
        rowKind: { field: 'kind', value: 'total' },
        label: { field: 'group', value: '合计' },
      },
    ];
    it('缺省/显式null保留空；zero只影响汇总，不改明细或空行集', (): void => {
      const input: DataRow[] = [{ group: 'A', amount: null }, { group: 'A' }];
      for (const policy of [undefined, 'null', 'zero'] as const) {
        const configured = operators.map((op): ComputeOperator & { allMissing: typeof policy } => ({ ...op, allMissing: policy }));
        const result = applyComputation(configured, input);
        expect(result.slice(0, 2).map((row): FieldValue => row.amount)).toEqual([null, undefined]);
        expect(result.slice(2).map((row): FieldValue => row.amount)).toEqual(
          policy === 'zero' ? [0, 0] : [null, null],
        );
        expect(applyComputation(configured, [])).toEqual([]);
      }
      expect(input).toEqual([{ group: 'A', amount: null }, { group: 'A' }]);
    });
    it('zero策略仍保留负数、真实零、溢出null，不重复累加小计', (): void => {
      const configured = operators.map((op): ComputeOperator & { allMissing: 'zero' } => ({ ...op, allMissing: 'zero' as const }));
      expect(
        applyComputation(configured, [
          { group: 'A', amount: -20 },
          { group: 'A', amount: 0 },
          { group: 'B', amount: 5 },
        ]).at(-1)?.amount,
      ).toBe(-15);
      for (const amount of [NaN, Infinity, 'bad']) {
        expect(applyComputation(configured, [{ group: 'A', amount }]).at(-1)?.amount).toBeNull();
      }
      expect(
        applyComputation(configured, [
          { group: 'A', amount: Number.MAX_VALUE },
          { group: 'A', amount: Number.MAX_VALUE },
        ]).at(-1)?.amount,
      ).toBeNull();
    });
  });
});

describe('compute-dependencies', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  const fixture = (): Page => {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          new URL('../../../page/fixtures/contract-valid/cross-source-page.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  };
  const op: JoinAggregateOperator = {
    op: 'joinAggregate',
    source: 'aux',
    keys: [
      { local: 'a', foreign: 'a' },
      { local: 'b', foreign: 'b' },
    ],
    values: [{ field: 'amount', output: 'income', aggregate: 'unique' }],
    onMissing: 'null',
  };

  describe('IOC F2 跨源计算与批次', (): void => {
    it('组合键无分隔符碰撞、成功缺行保留主行、负数保留、不修改输入', (): void => {
      const rows = [
        { a: 'x|y', b: 'z' },
        { a: 'x', b: 'y|z' },
      ];
      expect(
        applyComputation([op], rows, new Map([['aux', [{ a: 'x|y', b: 'z', amount: -1200 }]]])),
      ).toEqual([
        { ...rows[0], income: -1200 },
        { ...rows[1], income: null },
      ]);
      expect(rows[0]).not.toHaveProperty('income');
    });
    it('重复键必须显式求和，全部缺失不当 0，缺键不做关联', (): void => {
      const rows = [{ a: 'A', b: 'B' }];
      const deps = new Map([
        [
          'aux',
          [
            { a: 'A', b: 'B', amount: 100 },
            { a: 'A', b: 'B', amount: 200 },
          ],
        ],
      ]);
      expect((): DataRow[] => applyComputation([op], rows, deps)).toThrow('重复组合键');
      const sum: JoinAggregateOperator = { ...op, values: [{ ...op.values[0], aggregate: 'sum' }] };
      expect(applyComputation([sum], rows, deps)[0].income).toBe(300);
      expect(
        applyComputation([sum], rows, new Map([['aux', [{ a: 'A', b: 'B', amount: null }]]]))[0]
          .income,
      ).toBeNull();
      expect(applyComputation([sum], [{ a: 'A' }], deps)).toEqual([]);
    });
    it('无组件直连的依赖也进入调度，inline 同步算出快照', (): void => {
      let state: PageDataSnapshots = new Map();
      const stop = orchestrate(fixture(), {
        async fetchData(): Promise<never> {
          throw Error('不应查询');
        },
      }).subscribe((next): PageDataSnapshots => (state = next));
      expect(state.get('customers')).toMatchObject({
        status: 'ready',
        rows: [
          { customerId: 'A', revenue: 80 },
          { customerId: 'B', revenue: null },
        ],
      });
      stop();
    });
    it('新旧筛选不混批、过期请求取消且迟到不覆盖；依赖失败不伪装缺行', async (): Promise<void> => {
      const page = fixture();
      page.filters = [{ id: 'region', type: 'dimension', dimension: 'region' }];
      for (const [id, source] of Object.entries(page.dataSources)) {
        const fields = Object.fromEntries(
          Object.entries(source.fields).map(([name, field]): [string, QueryField] => [
            name,
            name === 'revenue' ? field : { ...field, queryField: name },
          ]),
        );
        const querySource: QueryDataSource = {
          ...source,
          fields,
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [id === 'customers' ? 'customerId' : 'partyNumber'],
                    output_metrics: id === 'customers' ? [] : ['amount'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: { region: { target: 'dimension', queryField: 'region' } },
            },
          },
        };
        page.dataSources[id] = querySource;
      }
      const calls: Array<{
        id: string;
        signal?: AbortSignal;
        resolve: (value: DataGatewayResult) => void;
        reject: (error: unknown) => void;
      }> = [];
      const gateway: DataGateway = {
        fetchData(_query, context, signal): Promise<DataGatewayResult> {
          return new Promise((resolve, reject): number =>
            calls.push({
              id: requiredFixture(context?.dataSourceIds?.[0], 'request source ID'),
              signal,
              resolve,
              reject,
            }),
          );
        },
      };
      const filters = createFilterState(new Map());
      let state: PageDataSnapshots = new Map();
      const stop = orchestrate(page, gateway, filters).subscribe(
        (next): PageDataSnapshots => (state = next),
      );
      requiredFixture(
        calls.find((c): boolean => c.id === 'customers'),
        'customers request',
      ).resolve({ rows: [{ customerId: 'A' }] });
      await flush();
      expect(state.get('customers')?.status).toBe('loading');
      filters.write('region', { type: 'dimension', dimension: 'region', values: ['new'] });
      expect(calls[1].signal?.aborted).toBe(true);
      calls[1].resolve({ rows: [{ partyNumber: 'A', amount: 999 }] });
      calls[2].resolve({ rows: [{ customerId: 'A' }] });
      await flush();
      expect(state.get('customers')?.status).toBe('loading');
      calls[3].resolve({ rows: [{ partyNumber: 'A', amount: 20 }], totalCount: 1 });
      await flush();
      expect(state.get('customers')).toMatchObject({
        status: 'ready',
        rows: [{ customerId: 'A', revenue: 20 }],
      });
      filters.write('region', { type: 'dimension', dimension: 'region', values: ['failed'] });
      calls[4].resolve({ rows: [{ customerId: 'A' }] });
      calls[5].reject(Object.assign(Error('private input'), { code: 'DQE_TIMEOUT' }));
      await flush();
      expect(state.get('customers')).toMatchObject({
        status: 'error',
        error: { code: 'DQE_TIMEOUT' },
      });
      expect(JSON.stringify(state.get('customers'))).not.toContain('private input');
      stop();
    });
  });

  it('声明完整结果的辅助查询总数不一致时，继续使用返回行计算', async (): Promise<void> => {
    const page = fixture();
    page.dataSources.revenue = {
      fields: {
        partyNumber: { type: 'string', role: 'dimension', queryField: 'partyNumber' },
        amount: {
          type: 'number',
          role: 'measure',
          unit: '元',
          collapsible: true,
          queryField: 'amount',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['partyNumber'],
                output_metrics: ['amount'],
                filter: { dims: [], metrics: [] },
                order: {},
              },
            ],
          },
        },
      },
    };
    let state: PageDataSnapshots = new Map();
    const stop = orchestrate(page, {
      async fetchData(): Promise<{
        rows: Array<{ partyNumber: string; amount: number }>;
        totalCount: number;
      }> {
        return { rows: [{ partyNumber: 'A', amount: 100 }], totalCount: 2 };
      },
    }).subscribe((next): PageDataSnapshots => (state = next));
    await flush();
    expect(state.get('customers')).toMatchObject({
      status: 'ready',
      rows: [
        { customerId: 'A', revenue: 100 },
        { customerId: 'B', revenue: null },
      ],
    });
    stop();
  });

  it('不同采集时刻的初始行直接组合，不触发首屏重查', async (): Promise<void> => {
    const page = fixture();
    for (const [id, source] of Object.entries(page.dataSources)) {
      const initialRows: Row[] =
        id === 'customers' ? [{ customerId: 'A' }] : [{ partyNumber: 'A', amount: 999 }];
      page.dataSources[id] = {
        ...source,
        fields: Object.fromEntries(
          Object.entries(source.fields).map(([name, field]): [string, QueryField] => [
            name,
            name === 'revenue' ? field : { ...field, queryField: name },
          ]),
        ),
        source: {
          type: 'query',
          resultScope: 'complete',
          initial: {
            capturedAt: id === 'customers' ? '2026-01-01T00:00:00Z' : '2026-02-01T00:00:00Z',
            rows: initialRows,
          },
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [id === 'customers' ? 'customerId' : 'partyNumber'],
                  output_metrics: id === 'customers' ? [] : ['amount'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      };
    }
    const ids: string[] = [];
    let state: PageDataSnapshots = new Map();
    const stop = orchestrate(page, {
      async fetchData(
        _query,
        context,
      ): Promise<{
        rows: Array<{ customerId: string }> | Array<{ partyNumber: string; amount: number }>;
      }> {
        const id = requiredFixture(context?.dataSourceIds?.[0], 'request source ID');
        ids.push(id);
        return {
          rows: id === 'customers' ? [{ customerId: 'A' }] : [{ partyNumber: 'A', amount: 20 }],
        };
      },
    }).subscribe((next): PageDataSnapshots => (state = next));
    expect(state.get('customers')?.status).toBe('ready');
    await flush();
    expect(ids).toEqual([]);
    expect(state.get('customers')).toMatchObject({
      status: 'ready',
      rows: [{ customerId: 'A', revenue: 999 }],
    });
    stop();
  });
});

describe('compute-orchestration', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  const subtotal = [
    {
      op: 'groupSubtotal' as const,
      groupBy: 'type',
      measures: ['amount'],
      rowKind: { field: 'row-kind' as const, value: 'subtotal' as const },
      labelSuffix: '合计',
    },
  ];

  const rowKinds = (snapshots: PageDataSnapshots, sourceId: string): FieldValue[][] => {
    const snapshot = snapshots.get(sourceId);
    return snapshot?.status === 'ready'
      ? snapshot.rows.map((row): FieldValue[] => [row.type, row.amount, row['row-kind']])
      : [];
  };

  function inlinePage(): Page {
    return {
      schemaVersion: '6.5',
      id: 'inline-compute',
      dataSources: {
        forecast: {
          fields: {
            type: { type: 'string', role: 'dimension' },
            'row-kind': { type: 'string', role: 'dimension', nullable: true },
            amount: { type: 'number', role: 'measure', collapsible: true, nullable: true },
          },
          compute: subtotal,
          source: {
            type: 'inline',
            rows: [
              { type: '类型A', amount: 100 },
              { type: '类型A', amount: 200 },
            ],
          },
        },
      },
      sections: [
        {
          id: 'body',
          components: [
            {
              id: 'grid',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'forecast' },
              props: { columns: [{ field: 'type' }] },
            },
          ],
        },
      ],
    };
  }

  function queryPage(): Page {
    return {
      schemaVersion: '6.5',
      id: 'query-compute',
      dataSources: {
        forecast: {
          fields: {
            type: { queryField: '类型', type: 'string', role: 'dimension' },
            'row-kind': { type: 'string', role: 'dimension', nullable: true },
            amount: {
              queryField: '金额',
              type: 'number',
              role: 'measure',
              collapsible: true,
              nullable: true,
            },
          },
          compute: subtotal,
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['类型'],
                    output_metrics: ['金额'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'body',
          components: [
            {
              id: 'grid',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'forecast' },
              props: { columns: [{ field: 'type' }] },
            },
          ],
        },
      ],
    };
  }

  /**
   * 计算阶段收敛在数据快照成型的同一处:两条路径都过算子,否则 inline 骨架
   * 与线上行为会分叉,而分叉只在真数据接入时才会暴露。
   */
  describe('inline 与 query 两条路径都经过计算阶段', (): void => {
    it('inline 行同步进入快照时已折叠', (): void => {
      let snapshots: PageDataSnapshots = new Map();
      orchestrate(inlinePage(), {
        async fetchData(): Promise<never> {
          throw new Error('inline 页面不应访问数据网关');
        },
      }).subscribe((next): void => {
        snapshots = next;
      });

      expect(rowKinds(snapshots, 'forecast')).toEqual([
        ['类型A', 100, null],
        ['类型A', 200, null],
        ['类型A合计', 300, 'subtotal'],
      ]);
    });

    it('远程执行结果落地时同样折叠', async (): Promise<void> => {
      const gateway: DataGateway = {
        async fetchData(): Promise<{ rows: Array<{ type: string; amount: number }> }> {
          return {
            rows: [
              { type: '类型A', amount: 100 },
              { type: '类型B', amount: 50 },
            ],
          };
        },
      };
      let snapshots: PageDataSnapshots = new Map();
      orchestrate(queryPage(), gateway).subscribe((next): void => {
        snapshots = next;
      });
      await flush();

      expect(rowKinds(snapshots, 'forecast')).toEqual([
        ['类型A', 100, null],
        ['类型A合计', 100, 'subtotal'],
        ['类型B', 50, null],
        ['类型B合计', 50, 'subtotal'],
      ]);
    });

    it('内嵌初始行同样折叠，不需要等一次远程执行', (): void => {
      const page = queryPage();
      const source = page.dataSources.forecast.source;
      if (source.type !== 'query') {
        throw new Error('测试固件应为 query 数据源');
      }
      source.initial = {
        capturedAt: '2026-04-01T00:00:00Z',
        rows: [{ type: '类型A', amount: 100 }],
      };

      let snapshots: PageDataSnapshots = new Map();
      orchestrate(page, {
        async fetchData(): Promise<never> {
          throw new Error('内嵌初始行命中时不应发起查询');
        },
      }).subscribe((next): void => {
        snapshots = next;
      });

      expect(rowKinds(snapshots, 'forecast')).toEqual([
        ['类型A', 100, null],
        ['类型A合计', 100, 'subtotal'],
      ]);
    });
  });
});

describe('union-keys-orchestration', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  it.each([0, 1])(
    '总数%s：并集等待同轮全部来源；筛选取消旧请求，迟到回执不混入组织或得分',
    async (totalCount): Promise<void> => {
      const input: unknown = JSON.parse(
        readFileSync(
          new URL('../../../page/fixtures/contract-valid/union-keys-demo.json', import.meta.url),
          'utf8',
        ),
      );
      const parsed = parsePage(input);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const page = parsed.page;
      page.filters = [{ id: 'scope', type: 'dimension', dimension: 'scope' }];
      for (const id of ['a', 'b']) {
        const query: QueryDataSource = {
          fields: {
            org: { type: 'string', role: 'dimension', queryField: '组织' },
            value: { type: 'number', role: 'measure', queryField: `${id}得分` },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['组织'],
                    output_metrics: [`${id}得分`],
                    filter: { dims: [], metrics: [] },
                  },
                ],
              },
              filterBindings: { scope: { target: 'dimension', queryField: '范围' } },
            },
          },
        };
        page.dataSources[id] = query;
      }
      const calls: Array<{
        id: string;
        signal?: AbortSignal;
        resolve: (value: DataGatewayResult) => void;
      }> = [];
      const gateway: DataGateway = {
        fetchData(_query, context, signal): Promise<DataGatewayResult> {
          return new Promise((resolve): number =>
            calls.push({
              id: requiredFixture(context?.dataSourceIds?.[0], 'request source ID'),
              signal,
              resolve,
            }),
          );
        },
      };
      const filters = createFilterState(new Map());
      let state: PageDataSnapshots = new Map();
      const stop = orchestrate(page, gateway, filters).subscribe(
        (next): PageDataSnapshots => (state = next),
      );
      try {
        expect(calls).toHaveLength(2);
        calls[0].resolve({ rows: [{ org: '旧组织', value: 999 }], totalCount: 1 });
        await flush();
        expect(state.get('combined')?.status).toBe('loading');
        filters.write('scope', { type: 'dimension', dimension: 'scope', values: ['新范围'] });
        expect(calls[1].signal?.aborted).toBe(true);
        await flush();
        expect(calls).toHaveLength(4);
        calls[1].resolve({ rows: [{ org: '迟到旧组织', value: 999 }], totalCount: 1 });
        calls[2].resolve({ rows: [{ org: '新甲', value: 0 }], totalCount });
        await flush();
        expect(state.get('combined')?.status).toBe('loading');
        calls[3].resolve({ rows: [{ org: '新乙', value: null }], totalCount });
        await flush();
        expect(state.get('combined')).toMatchObject({
          status: 'ready',
          totalCount: 2,
          rows: [
            { org: '新甲', a: 0, b: null, total: 0 },
            { org: '新乙', a: null, b: null, total: 0 },
          ],
        });
      } finally {
        stop();
      }
    },
  );
});
