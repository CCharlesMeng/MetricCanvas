import { describe, expect, it } from 'vitest';
import {
  normalizeQueryRows,
  type DataRow,
  type DataSource,
  type DataSnapshot,
  type Page,
  type UnionKeysOperator,
} from '@metriccanvas/page/internal';
import { applyComputation } from '../../src/compute';
import { computedSnapshots } from '../../src/compute/snapshots';
import { createTableUnionProgress } from '../../src/table/table-union-progress';
import { projectPeriodKeyUnions, tableKeyUnions } from '../../src/table/table-key-union';
import type { ScreenProgress } from '../../src/screen-progress';
import { fixtureValue } from '../fixtures/required';

const op: UnionKeysOperator = { op: 'unionKeys', sources: ['a', 'b'], keys: ['org'] };

describe('组织键并集求值', (): void => {
  it('按首次出现顺序合并，同键不同类型不混同，输入不变', (): void => {
    const dependencies = new Map<string, DataRow[]>([
      ['a', [{ org: 0, value: 1 }, { org: '0' }, { org: false }]],
      ['b', [{ org: '乙' }, { org: 0 }]],
    ]);
    const before = structuredClone(dependencies);
    expect(applyComputation([op], [], dependencies)).toEqual([
      { org: 0 },
      { org: '0' },
      { org: false },
      { org: '乙' },
    ]);
    expect(dependencies).toEqual(before);
    expect(
      applyComputation(
        [op],
        [],
        new Map([
          ['a', []],
          ['b', []],
        ]),
      ),
    ).toEqual([]);
  });
  it('组合键不会因分隔符碰撞，单来源重复键不静默折叠', (): void => {
    const composite = { ...op, keys: ['org', 'team'] };
    const a = [
      { org: 'x|y', team: 'z' },
      { org: 'x', team: 'y|z' },
    ];
    expect(
      applyComputation(
        [composite],
        [],
        new Map([
          ['a', a],
          ['b', []],
        ]),
      ),
    ).toEqual(a);
    expect((): DataRow[] =>
      applyComputation(
        [op],
        [],
        new Map([
          ['a', [{ org: '甲' }, { org: '甲' }]],
          ['b', []],
        ]),
      ),
    ).toThrow('重复组合键');
  });
  it.each([NaN, Infinity, []])('拒绝非法组织键 %s', (value): void => {
    expect((): DataRow[] =>
      applyComputation(
        [op],
        [],
        new Map([
          ['a', [{ org: value } as DataRow]],
          ['b', []],
        ]),
      ),
    ).toThrow('组织键类型不合法');
  });
  it.each([undefined, null, '', '   '])('跳过空组织键 %s，其余行保留', (value): void => {
    expect(
      applyComputation(
        [op],
        [],
        new Map([
          ['a', [{ org: value } as DataRow, { org: '甲' }]],
          ['b', []],
        ]),
      ),
    ).toEqual([{ org: '甲' }]);
  });
  it('缺依赖不视作空集，归一化失配的维度不能变成组织键', (): void => {
    expect((): DataRow[] => applyComputation([op], [], new Map([['a', []]]))).toThrow(
      '并集依赖尚未完成',
    );
    const normalized = normalizeQueryRows([{ org: 12 }], {
      org: { type: 'string', role: 'dimension', queryField: 'org' },
    });
    if (!normalized.ok) {
      throw Error('归一化失败');
    }
    expect((): DataRow[] =>
      applyComputation(
        [op],
        [],
        new Map([
          ['a', normalized.rows],
          ['b', []],
        ]),
      ),
    ).toThrow('组织键类型不合法');
  });
});

describe('完整快照边界', (): void => {
  const fields = { org: { type: 'string', role: 'dimension' } } as const;
  const query: DataSource = {
    fields: { org: { ...fields.org, queryField: '组织' } },
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: ['组织'], output_metrics: [] }] },
      },
    },
  };
  const sources = new Map<string, DataSource>([
    ['a', query],
    ['b', { fields, source: { type: 'inline', rows: [] } }],
    ['combined', { fields, source: { type: 'inline', rows: [] }, compute: [op] }],
  ]);
  const calculate = (snapshot: DataSnapshot, allowZeroTotal = false): Map<string, DataSnapshot> =>
    computedSnapshots(
      sources,
      new Map<string, DataSnapshot>([
        ['a', snapshot],
        ['b', { status: 'empty' }],
        ['combined', { status: 'empty', totalCount: 0 }],
      ]),
      undefined,
      { allowZeroTotal },
    );
  it('行集合变化后更新 totalCount', (): void => {
    expect(
      calculate({ status: 'ready', rows: [{ org: '甲' }, { org: '乙' }], totalCount: 2 }).get(
        'combined',
      ),
    ).toMatchObject({ status: 'ready', rows: [{ org: '甲' }, { org: '乙' }], totalCount: 2 });
  });
  it.each([
    { status: 'loading' },
    { status: 'error', error: { code: 'DQE_EXECUTION_ERROR', message: '失败' } },
    { status: 'ready', rows: [{ org: '甲' }], totalCount: 10 },
  ] as DataSnapshot[])('等待或传播异常，不生成部分总分 %s', (snapshot): void => {
    expect(calculate(snapshot).get('combined')?.status).toBe(
      snapshot.status === 'loading' ? 'loading' : 'error',
    );
    expect(calculate(snapshot, true).get('combined')?.status).toBe(
      snapshot.status === 'loading' ? 'loading' : 'error',
    );
  });
  it('仅显示允许零总数，原始输入保留；完整计算仍拒绝', (): void => {
    const snapshot: DataSnapshot = {
      status: 'ready',
      rows: [{ org: '甲' }, { org: '乙' }],
      totalCount: 0,
    };
    const before = structuredClone(snapshot);
    const shown = calculate(snapshot, true);
    expect(shown.get('combined')).toMatchObject({
      status: 'ready',
      totalCount: 2,
      rows: snapshot.rows,
    });
    expect(shown.get('a')).toMatchObject({ totalCount: 0 });
    expect(calculate(snapshot).get('combined')?.status).toBe('error');
    expect(snapshot).toEqual(before);
  });
  it('零总数兼容不放宽非法总数、重复键和空结果', (): void => {
    for (const totalCount of [-1, 0.5, NaN, Infinity, 1, 3]) {
      expect(
        calculate({ status: 'ready', rows: [{ org: '甲' }, { org: '乙' }], totalCount }, true).get(
          'combined',
        )?.status,
      ).toBe('error');
    }
    expect(
      calculate({ status: 'ready', rows: [{ org: '甲' }, { org: '甲' }], totalCount: 0 }, true).get(
        'combined',
      )?.status,
    ).toBe('error');
    expect(calculate({ status: 'empty', totalCount: 0 }, true).get('combined')).toMatchObject({
      status: 'empty',
      totalCount: 0,
    });
  });
  it.each([
    [2, false, 'ready'],
    [1, false, 'error'],
    [3, true, 'error'],
    [0, false, 'error'],
    [0, true, 'ready'],
  ] as const)(
    '透视前两条记录合并为一个组织，服务总数 %s、显示兼容 %s',
    (totalCount, allowZeroTotal, status): void => {
      const pivot: DataSource = {
        ...query,
        compute: [
          {
            op: 'pivot',
            keyFields: ['org'],
            categoryField: 'category',
            valueField: 'score',
            columns: [
              { output: 'commercial', categories: ['商务'] },
              { output: 'contract', categories: ['合同'] },
            ],
          },
        ],
      };
      const raw = new Map<string, DataSnapshot>([
        [
          'a',
          {
            status: 'ready',
            totalCount,
            rows: [
              { org: '甲', category: '商务', score: 0 },
              { org: '甲', category: '合同', score: 10 },
            ],
          },
        ],
        ['b', { status: 'empty' }],
        ['combined', { status: 'empty' }],
      ]);
      const actual = computedSnapshots(new Map([...sources, ['a', pivot]]), raw, undefined, {
        allowZeroTotal,
      });
      expect(actual.get('combined')?.status).toBe(status);
      if (status === 'ready') {
        expect(actual.get('combined')).toMatchObject({ totalCount: 1, rows: [{ org: '甲' }] });
      }
      expect(actual.get('a')).toMatchObject({ totalCount });
    },
  );
  it('有显式查询窗口的零总数回执不能作为并集输入', (): void => {
    const windowed = structuredClone(query);
    if (windowed.source.type !== 'query' || !windowed.source.query.body) {
      throw Error('测试需要具备请求体的查询来源');
    }
    windowed.source.query.body.dsl_list[0].order = { limit: 10, offset: 0 };
    const actual = computedSnapshots(
      new Map([...sources, ['a', windowed]]),
      new Map<string, DataSnapshot>([
        ['a', { status: 'ready', rows: [{ org: '甲' }], totalCount: 0 }],
        ['b', { status: 'empty' }],
        ['combined', { status: 'empty' }],
      ]),
      undefined,
      { allowZeroTotal: true },
    );
    expect(actual.get('combined')?.status).toBe('error');
  });
});

describe('表格键并集渐进显示与期间裁剪', (): void => {
  const dim = { type: 'string', role: 'dimension' } as const;
  const num = { type: 'number', role: 'measure', nullable: true } as const;
  const querySource = (
    field: string,
    metric: string,
    period?: 'month' | 'quarter',
  ): DataSource => ({
    fields: { org: { ...dim, queryField: '组织' }, [field]: { ...num, queryField: metric } },
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: ['组织'], output_metrics: [metric] }] },
        ...(period
          ? {
              filterBindings: {
                mtime: {
                  target: 'time',
                  periodPolicy: { kind: 'selection', supportedPeriods: [period] },
                },
              },
            }
          : {}),
      },
    },
  });
  const scalarSource = (): DataSource => ({
    fields: { avg: { ...num, queryField: '均值' } },
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: [], output_metrics: ['均值'] }] },
      },
    },
  });

  function unionTableSources(
    unionSources: string[],
    includePeriod: boolean,
  ): Record<string, DataSource> {
    return {
      fast: querySource('a', '指标A'),
      slow: querySource('b', '指标B'),
      extra: querySource('delta', '变化', includePeriod ? 'month' : undefined),
      ...(includePeriod ? { quarter: querySource('qDelta', '季变化', 'quarter') } : {}),
      avg: scalarSource(),
      combined: {
        fields: {
          org: dim,
          a: num,
          b: num,
          delta: num,
          ...(includePeriod ? { qDelta: num } : {}),
          avg: num,
        },
        source: { type: 'inline', rows: [] },
        compute: [
          { op: 'unionKeys', sources: unionSources, keys: ['org'] },
          {
            op: 'joinAggregate',
            source: 'fast',
            keys: [{ local: 'org', foreign: 'org' }],
            values: [{ field: 'a', output: 'a', aggregate: 'unique' }],
            onMissing: 'null',
          },
          {
            op: 'joinAggregate',
            source: 'slow',
            keys: [{ local: 'org', foreign: 'org' }],
            values: [{ field: 'b', output: 'b', aggregate: 'unique' }],
            onMissing: 'null',
          },
          {
            op: 'joinAggregate',
            source: 'extra',
            keys: [{ local: 'org', foreign: 'org' }],
            values: [{ field: 'delta', output: 'delta', aggregate: 'unique' }],
            onMissing: 'null',
          },
          ...(includePeriod
            ? [
                {
                  op: 'joinAggregate' as const,
                  source: 'quarter',
                  keys: [{ local: 'org', foreign: 'org' }],
                  values: [{ field: 'qDelta', output: 'qDelta', aggregate: 'unique' as const }],
                  onMissing: 'null' as const,
                },
              ]
            : []),
          {
            op: 'joinAggregate',
            source: 'avg',
            keys: [],
            values: [{ field: 'avg', output: 'avg', aggregate: 'unique' }],
            onMissing: 'null',
          },
        ],
      },
    };
  }
  function unionTablePage(unionSources: string[], includePeriod = false): Page {
    const dataSources = unionTableSources(unionSources, includePeriod);
    return {
      id: 'union-progress-test',
      schemaVersion: '6.135',
      layout: 'dashboard',
      meta: { title: '测试' },
      dataSources,
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'table',
              layout: { span: 12 },
              type: 'table',
              data: { main: 'combined' },
              props: {
                rowKey: 'org',
                columns: [
                  { field: 'org', title: '组织' },
                  { field: 'a', title: 'A' },
                  { field: 'b', title: 'B' },
                  {
                    field: 'delta',
                    title: '变化',
                    ...(includePeriod
                      ? { visibleWhen: { filter: 'mtime', part: 'mode', op: 'eq', value: 'month' } }
                      : {}),
                  },
                  ...(includePeriod
                    ? [
                        {
                          field: 'qDelta',
                          title: '季变化',
                          visibleWhen: {
                            filter: 'mtime',
                            part: 'mode' as const,
                            op: 'eq' as const,
                            value: 'quarter' as const,
                          },
                        },
                      ]
                    : []),
                  { field: 'avg', title: '均值' },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  function extraOnlySnapshots(): Map<string, DataSnapshot> {
    return new Map<string, DataSnapshot>([
      ['fast', { status: 'loading' }],
      ['slow', { status: 'loading' }],
      [
        'extra',
        {
          status: 'ready',
          rows: [
            { org: '仅补列', delta: 9 },
            { org: '甲', delta: 1.5 },
          ],
          totalCount: 2,
        },
      ],
      ['avg', { status: 'loading' }],
      ['combined', { status: 'loading' }],
    ]);
  }
  it('无期间分支、unionKeys 子集配额外 joinAggregate 补列时仍渐进展示且不凭补列源扩行', (): void => {
    const page = unionTablePage(['fast', 'slow']);
    const sources = new Map(Object.entries(page.dataSources));
    expect([...tableKeyUnions(page).keys()]).toEqual(['combined']);
    const tracker = createTableUnionProgress(page);
    const progress = new Map<string, ScreenProgress>();

    // 仅额外补列源到达时，尚无 unionKeys 成员到达，不伪造行
    const onlyExtra = extraOnlySnapshots();
    tracker.update(sources, onlyExtra, progress);
    expect(progress.get('combined')).toBeUndefined();

    // fast 到达时立即展示甲，并直接使用已就绪的 extra 补列；slow 与 avg 进入 pending
    const withFast = new Map(onlyExtra);
    withFast.set('fast', { status: 'ready', rows: [{ org: '甲', a: 10 }], totalCount: 1 });
    tracker.update(sources, withFast, progress);
    expect(progress.get('combined')).toMatchObject({
      snapshot: { status: 'ready', rows: [{ org: '甲', a: 10, delta: 1.5 }] },
      pendingFields: ['b', 'avg'],
    });

    // 截断的标量快照不提前填入，保持 pending
    const truncatedScalar = new Map(withFast);
    truncatedScalar.set('avg', { status: 'ready', rows: [{ avg: 50 }], totalCount: 2 });
    tracker.update(sources, truncatedScalar, progress);
    expect(progress.get('combined')?.pendingFields).toEqual(['b', 'avg']);

    // 全部就绪后保留到达顺序，新键乙追加在甲之后，且不引入“仅补列”
    const complete = new Map<string, DataSnapshot>([
      ['fast', { status: 'ready', rows: [{ org: '甲', a: 10 }], totalCount: 1 }],
      [
        'slow',
        {
          status: 'ready',
          rows: [
            { org: '乙', b: 20 },
            { org: '甲', b: 12 },
          ],
          totalCount: 2,
        },
      ],
      [
        'extra',
        {
          status: 'ready',
          rows: [
            { org: '仅补列', delta: 9 },
            { org: '甲', delta: 1.5 },
          ],
          totalCount: 2,
        },
      ],
      ['avg', { status: 'ready', rows: [{ avg: 50 }], totalCount: 1 }],
      [
        'combined',
        {
          status: 'ready',
          rows: [
            {
              org: '乙',
              a: null,
              b: 20,
              delta: null,
              avg: 50,
            },
            {
              org: '甲',
              a: 10,
              b: 12,
              delta: 1.5,
              avg: 50,
            },
          ],
          totalCount: 2,
        },
      ],
    ]);
    tracker.update(sources, complete, progress);
    expect(progress.get('combined')).toBeUndefined();
    expect(complete.get('combined')).toMatchObject({
      status: 'ready',
      rows: [
        {
          org: '甲',
          a: 10,
          b: 12,
          delta: 1.5,
          avg: 50,
        },
        {
          org: '乙',
          a: null,
          b: 20,
          delta: null,
          avg: 50,
        },
      ],
    });
  });

  it('unionKeys 包含期间分支成员时，projectPeriodKeyUnions 仍只裁剪失配且已无关联的期间成员', (): void => {
    const page = unionTablePage(['fast', 'slow', 'extra', 'quarter'], true);
    const projected = new Map(Object.entries(page.dataSources));
    const combined = fixtureValue(projected.get('combined'));
    if (combined.source.type !== 'inline') {
      throw Error('expected inline union source');
    }
    projected.set('combined', {
      ...combined,
      source: combined.source,
      compute: fixtureValue(combined.compute).filter(
        (operator): boolean => operator.op !== 'joinAggregate' || operator.source !== 'quarter',
      ),
    });
    projectPeriodKeyUnions(page, projected, {
      declarations: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'date',
          label: '统计期间',
        },
      ],
      filters: new Map([
        [
          'mtime',
          {
            type: 'timeRange',
            from: '2026-10-01',
            to: '2026-10-31',
            selection: { mode: 'month', value: '2026-10' },
          },
        ],
      ]),
    });
    expect(projected.get('combined')?.compute?.[0]).toEqual({
      op: 'unionKeys',
      sources: ['fast', 'slow', 'extra'],
      keys: ['org'],
    });
  });
});

describe('严格去重算子 distinct', (): void => {
  it('区分同形异型键并合并内容相同的嵌套值', (): void => {
    const first = { region: true, items: [{ id: '甲' }] };
    const rows = [first, structuredClone(first), { region: 0 }, { region: '0' }];
    expect(applyComputation([{ op: 'distinct', keys: ['region'] }], rows)).toEqual([
      first,
      { region: 0 },
      { region: '0' },
    ]);
  });

  it.each([Infinity, NaN])('拒绝非有限数值键 %s', (region): void => {
    expect((): DataRow[] =>
      applyComputation([{ op: 'distinct', keys: ['region'] }], [{ region }]),
    ).toThrow('类型不合法');
  });

  it('不把不同异常原值归一化出的空单元格视作相同', (): void => {
    const normalized = normalizeQueryRows(
      [
        { org: '甲', id: 1 },
        { org: '甲', id: 2 },
      ],
      {
        org: { type: 'string', role: 'dimension', queryField: 'org' },
        id: { type: 'string', role: 'dimension', queryField: 'id' },
      },
    );
    if (!normalized.ok) {
      throw Error('归一化失败');
    }
    expect((): DataRow[] =>
      applyComputation([{ op: 'distinct', keys: ['org'] }], normalized.rows),
    ).toThrow('字段值不一致');
    expect((): DataRow[] =>
      applyComputation([{ op: 'distinct', keys: ['id'] }], normalized.rows),
    ).toThrow('存在非法原始值');
  });

  it('按声明键保留首次出现顺序合并完全一致的重复行，且不修改原输入', (): void => {
    const rows: DataRow[] = [
      { region: '华东', rule: '是', delegate: '否' },
      { region: '华南', rule: '否', delegate: '是' },
      { region: '华东', rule: '是', delegate: '否' },
    ];
    const before = structuredClone(rows);
    expect(applyComputation([{ op: 'distinct', keys: ['region'] }], rows)).toEqual([
      { region: '华东', rule: '是', delegate: '否' },
      { region: '华南', rule: '否', delegate: '是' },
    ]);
    expect(rows).toEqual(before);
  });

  it('同键多行其他字段值不一致时直接报错，拒绝静默吞错', (): void => {
    const rows: DataRow[] = [
      { region: '华东', rule: '是' },
      { region: '华东', rule: '否' },
    ];
    expect((): DataRow[] => applyComputation([{ op: 'distinct', keys: ['region'] }], rows)).toThrow(
      '字段值不一致',
    );
  });

  it.each([null, undefined, '', '   '])('去重键为空值 %s 时直接报错', (value): void => {
    expect((): DataRow[] =>
      applyComputation(
        [{ op: 'distinct', keys: ['region'] }],
        [{ region: value, rule: '是' } as DataRow],
      ),
    ).toThrow('不能为空');
  });

  it('快照去重后同步更新 totalCount，且复合键不碰撞', (): void => {
    const source: DataSource = {
      fields: {
        region: { type: 'string', role: 'dimension', queryField: '地区部' },
        rule: { type: 'string', role: 'dimension', queryField: '地区部是否销售管理规定' },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                query_type: 'object',
                object_type: 'Obj',
                output_fields: ['地区部', '地区部是否销售管理规定'],
                filter: { fields: [] },
                order: {},
              },
            ],
          },
        },
      },
      compute: [{ op: 'distinct', keys: ['region'] }],
    };
    const result = computedSnapshots(
      new Map([['dept', source]]),
      new Map<string, DataSnapshot>([
        [
          'dept',
          {
            status: 'ready',
            totalCount: 3,
            rows: [
              { region: '华东', rule: '是' },
              { region: '华东', rule: '是' },
              { region: '华南', rule: '否' },
            ],
          },
        ],
      ]),
    );
    expect(result.get('dept')).toMatchObject({
      status: 'ready',
      totalCount: 2,
      rows: [
        { region: '华东', rule: '是' },
        { region: '华南', rule: '否' },
      ],
    });
  });
});
