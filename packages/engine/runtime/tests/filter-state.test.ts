import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { build } from 'esbuild';
import { render } from 'svelte/server';
import { type Component } from 'svelte';
import {
  createFilterState,
  initialFilterValues,
  type FilterValue,
  type FilterValues,
} from '../src/filter-state';
import {
  type FilterValue as __m_FilterValue_2,
  type FilterValues as __m_FilterValues_2,
} from '@metriccanvas/data-execution/runtime';
import {
  type FilterDeclaration,
  parsePage,
  type Page,
  filterGroupOptions,
} from '@metriccanvas/page/internal';
import { applyCommitTransition, expandIntentChanges } from '../src/filter-state/commit';
import {
  applyCandidateReceipt,
  computeBlockedFilters,
  invalidateDependents,
  propagateBlockedFilters,
  reconcileCandidateReceipt,
} from '../src/filter-state/gates';
import {
  applyLinkedDefaults,
  initializeFilterValues,
  normalizeFilterValue,
  sameFilterValue,
} from '../src/filter-state/normalize';
import { type FilterStoreContext } from '../src/filter-state/types';
import {
  filterSearch,
  hasExplicitDimensionClear,
  parseFilterSearch,
  requestsRollingFinalization,
  resolveURLRestoreValues,
} from '../src/filter-state/url';
import {
  createLastFilterRecorder,
  type LastFilterRequest,
  type LastFilterStatus,
  type FilterValues as __m_FilterValues_3,
} from '../src';
import { compilePresentation } from '../src/presentation';
import type { Presentation } from '../src/internal';
import { requiredFixture } from './required-fixture';

describe('filter-state', (): void => {
  const region: FilterValue = { type: 'dimension', dimension: 'region', values: ['华东', '华南'] };
  const june: FilterValue = { type: 'timeRange', from: '2026-06-01', to: '2026-06-30' };

  /** 收集订阅推送,便于断言通知次数与内容 */
  function collect(state: ReturnType<typeof createFilterState>): { pushes: FilterValues[]; unsubscribe: () => void } {
    const pushes: FilterValues[] = [];
    const unsubscribe = state.subscribe((values): void => {
      pushes.push(values);
    });
    return { pushes, unsubscribe };
  }

  describe('筛选状态 store:订阅与回写', (): void => {
    it('subscribe 立即同步收到当前值(svelte store 契约)', (): void => {
      const state = createFilterState(new Map<string, FilterValue>([['f-region', region]]));
      const { pushes } = collect(state);
      expect(pushes).toHaveLength(1);
      expect(pushes[0].get('f-region')).toEqual(region);
    });

    it('write 后订阅者收到含新值的推送,且每次推送是新 Map 实例', (): void => {
      const state = createFilterState();
      const { pushes } = collect(state);
      state.write('f-time', june);
      expect(pushes).toHaveLength(2);
      expect(pushes[1].get('f-time')).toEqual(june);
      expect(pushes[1]).not.toBe(pushes[0]);
    });

    it('write(id, null) 清除该筛选器;空维度值数组等同清除', (): void => {
      const state = createFilterState(
        new Map<string, FilterValue>([
          ['f-region', region],
          ['f-time', june],
        ]),
      );
      const { pushes } = collect(state);
      state.write('f-region', null);
      expect(pushes[1].has('f-region')).toBe(false);
      state.write('f-time', { type: 'dimension', dimension: 'x', values: [] });
      expect(pushes[2].has('f-time')).toBe(false);
    });

    it('写入与当前相同的值不重复通知(tab 重复点击不引起重查)', (): void => {
      const state = createFilterState(new Map<string, FilterValue>([['f-region', region]]));
      const { pushes } = collect(state);
      state.write('f-region', { type: 'dimension', dimension: 'region', values: ['华东', '华南'] });
      expect(pushes).toHaveLength(1);
    });

    it('writeMany 原子更新多个联动筛选器且只通知一次', (): void => {
      const state = createFilterState();
      const { pushes } = collect(state);

      state.writeMany([
        [
          'inspection-office',
          {
            type: 'dimension',
            dimension: 'representative-office',
            values: ['XX代表处02'],
          },
        ],
        [
          'inspection-scope',
          {
            type: 'dimension',
            dimension: 'customer-scope',
            values: ['TOP100'],
          },
        ],
      ]);

      expect(pushes).toHaveLength(2);
      expect(pushes[1].get('inspection-office')).toMatchObject({
        values: ['XX代表处02'],
      });
      expect(pushes[1].get('inspection-scope')).toMatchObject({
        values: ['TOP100'],
      });
    });

    it('write 丢弃非法公历时间范围,不清除已有合法值且不通知', (): void => {
      const state = createFilterState(new Map<string, FilterValue>([['f-time', june]]));
      const { pushes } = collect(state);

      for (const value of [
        { type: 'timeRange' as const, from: '2026-02-29', to: '2026-03-01' },
        { type: 'timeRange' as const, from: '2026-07-21', to: '2026-07-20' },
        { type: 'timeRange' as const, from: '2026-07-20', to: '2026-07-20T18:00' },
        { type: 'timeRange' as const, from: '2026-07-20T24:00', to: '2026-07-20T24:01' },
      ]) {
        expect((): void => state.write('f-time', value)).not.toThrow();
      }

      expect(pushes).toHaveLength(1);
      expect(pushes[0].get('f-time')).toEqual(june);
    });

    it('退订后不再收到通知', (): void => {
      const state = createFilterState();
      const { pushes, unsubscribe } = collect(state);
      unsubscribe();
      state.write('f-region', region);
      expect(pushes).toHaveLength(1);
    });
  });

  describe('筛选状态 store:普通 URL', (): void => {
    const declarations: import('@metriccanvas/page/internal').FilterDeclaration[] = [
      {
        id: 'region',
        type: 'dimension',
        dimension: 'geo',
        hierarchy: [
          { id: 'geo', dimension: 'geo' },
          { id: 'office', dimension: 'office-code' },
        ],
        urlParams: { value: 'region', level: 'level' },
      },
      { id: 'period', type: 'timeRange', urlParams: { from: 'from', to: 'to' } },
      { id: 'flag', type: 'boolean' },
      { id: 'amount', type: 'numberRange' },
      { id: 'month', type: 'timePoint', granularity: 'month' },
      { id: 'keyword', type: 'search' },
    ];
    it('全部类型往返，保留多选、层级和特殊字符，不读取未声明参数', (): void => {
      const initial = new Map<string, FilterValue>([
        [
          'region',
          {
            type: 'dimension',
            dimension: 'office-code',
            level: 'office',
            values: ['华东,直营', 'A&/?+%'],
          },
        ],
        ['period', { type: 'timeRange', from: '2026-04-01', to: '2026-04-30' }],
        ['flag', { type: 'boolean', value: false }],
        ['amount', { type: 'numberRange', from: 0, to: 9 }],
        ['month', { type: 'timePoint', granularity: 'month', value: '2026-04' }],
        ['keyword', { type: 'search', query: '云迁移' }],
      ]);
      const source = createFilterState(initial);
      const restored = createFilterState();
      const search = source.toURL(declarations);
      expect(new URLSearchParams(search).getAll('region')).toEqual(['华东,直营', 'A&/?+%']);
      restored.fromURL(`${search}&unused=secret`, declarations);
      expect(collect(restored).pushes[0]).toEqual(initial);
    });
    it('接收方声明决定类型，非法范围和未知层级被忽略', (): void => {
      const state = createFilterState();
      state.fromURL(
        'region=A&level=unknown&from=2026-02-29&to=2026-03-01&amount.from=bad&flag=yes&month=2026-99',
        declarations,
      );
      expect(collect(state).pushes[0].size).toBe(0);
    });
    it('整体替换并通知，空状态不产生查询参数', (): void => {
      const state = createFilterState(new Map([['flag', { type: 'boolean', value: true }]]));
      const { pushes } = collect(state);
      state.fromURL('keyword=hello', declarations);
      expect(pushes).toHaveLength(2);
      expect(pushes[1]).toEqual(new Map([['keyword', { type: 'search', query: 'hello' }]]));
      expect(createFilterState().toURL()).toBe('');
    });
  });

  describe('筛选状态初值:按页面 filters 声明初始化', (): void => {
    it('维度 default 与绝对时间范围 default 直接成为初值;无 default 的不占位', (): void => {
      const values = initialFilterValues([
        { id: 'f-region', type: 'dimension', dimension: 'region', default: ['华东'] },
        { id: 'f-channel', type: 'dimension', dimension: 'channel' },
        { id: 'f-time', type: 'timeRange', default: { from: '2026-01-01', to: '2026-03-31' } },
      ]);
      expect(values.get('f-region')).toEqual({
        type: 'dimension',
        dimension: 'region',
        values: ['华东'],
      });
      expect(values.has('f-channel')).toBe(false);
      expect(values.get('f-time')).toEqual({
        type: 'timeRange',
        from: '2026-01-01',
        to: '2026-03-31',
      });
    });

    it('相对预设按打开时刻解析为绝对范围(last7d 含当天共 7 天)', (): void => {
      // 2026-07-20(本地时区)
      const now = new Date(2026, 6, 20);
      const values = initialFilterValues(
        [{ id: 'f-time', type: 'timeRange', default: 'last7d' }],
        now,
      );
      expect(values.get('f-time')).toEqual({
        type: 'timeRange',
        from: '2026-07-14',
        to: '2026-07-20',
      });
    });

    it('结构化相对时间 default 按打开时刻求值', (): void => {
      const now = new Date(2026, 6, 20);
      const values = initialFilterValues(
        [
          {
            id: 'f-time',
            type: 'timeRange',
            default: { unit: 'month', range: { kind: 'previousComplete' }, includeCurrent: false },
          },
        ],
        now,
      );
      expect(values.get('f-time')).toEqual({
        type: 'timeRange',
        from: '2026-06-01',
        to: '2026-06-30',
      });
    });

    it('datetime 精度的预设解析为 YYYY-MM-DDTHH:mm(datetime-local 可直接回显)', (): void => {
      // 2026-07-20 09:05(本地时区)
      const now = new Date(2026, 6, 20, 9, 5);
      const values = initialFilterValues(
        [{ id: 'f-time', type: 'timeRange', precision: 'datetime', default: 'today' }],
        now,
      );
      expect(values.get('f-time')).toEqual({
        type: 'timeRange',
        from: '2026-07-20T00:00',
        to: '2026-07-20T09:05',
      });
    });
  });

  describe('筛选状态 store:订阅方异常隔离(write 永不 throw)', (): void => {
    it('某个订阅方回调抛异常,write 不抛出、状态照常更新、其余订阅方照常收到通知', (): void => {
      const state = createFilterState();
      state.subscribe((): never => {
        throw new Error('坏订阅方');
      });
      const { pushes } = collect(state);
      expect((): void => state.write('f-region', region)).not.toThrow();
      expect(pushes[pushes.length - 1].get('f-region')).toEqual(region);
    });
  });

  describe('绑定声明的时间点下限', (): void => {
    const declarations = [
      {
        id: 'month',
        type: 'timePoint',
        granularity: 'month',
        required: true,
        default: '2026-10',
        min: '2020-06',
      },
    ] as const;
    const point = (value: string): FilterValue => ({
      type: 'timePoint',
      granularity: 'month',
      value,
    });
    it('直接、批量、键盘等回写共用下限，越界或清空不推送状态', (): void => {
      const state = createFilterState(new Map([['month', point('2026-10')]]), declarations);
      const { pushes } = collect(state);
      state.write('month', point('2020-05'));
      state.write('month', null);
      state.writeMany([['month', point('2019-12')]]);
      expect(pushes).toHaveLength(1);
      state.write('month', point('2020-06'));
      expect(pushes).toHaveLength(2);
      expect(pushes.at(-1)?.get('month')).toEqual(point('2020-06'));
    });
    it('URL忽略越界值，fromURL保留必选已应用值或默认值', (): void => {
      const state = createFilterState(undefined, declarations);
      state.fromURL('?month=2020-05', declarations);
      const { pushes } = collect(state);
      expect(pushes.at(-1)?.get('month')).toEqual(point('2026-10'));
      state.fromURL('?month=2020-06', declarations);
      state.fromURL('?month=2019-12', declarations);
      expect(pushes.at(-1)?.get('month')).toEqual(point('2020-06'));
    });
    it('日期精度也按包含式下限判断', (): void => {
      const dates = [
        { id: 'day', type: 'timePoint', granularity: 'date', min: '2020-06-15' },
      ] as const;
      const state = createFilterState(undefined, dates);
      const { pushes } = collect(state);
      state.write('day', { type: 'timePoint', granularity: 'date', value: '2020-06-14' });
      state.write('day', point('2020-07'));
      expect(pushes).toHaveLength(1);
      state.write('day', { type: 'timePoint', granularity: 'date', value: '2020-06-15' });
      expect(pushes).toHaveLength(2);
      state.write('day', null);
      expect(pushes.at(-1)?.has('day')).toBe(false);
    });
  });

  it('时间点下限拒绝越界初始状态，序列化沿用已绑定的URL键', (): void => {
    const declarations = [
      {
        id: 'month',
        type: 'timePoint',
        granularity: 'month',
        min: '2020-06',
        urlParams: { value: 'period' },
      },
    ] as const;
    expect((): ReturnType<typeof createFilterState> =>
      createFilterState(
        new Map([['month', { type: 'timePoint', granularity: 'month', value: '2020-05' }]]),
        declarations,
      ),
    ).toThrow('初值');
    const state = createFilterState(
      new Map([['month', { type: 'timePoint', granularity: 'month', value: '2020-06' }]]),
      declarations,
    );
    expect(state.toURL()).toBe('period=2020-06');
  });

  it('preserves explicit empty hierarchy through URL and recursively clears descendants once', (): void => {
    const declarations: import('@metriccanvas/page/internal').FilterDeclaration[] = [
      {
        id: 'org',
        type: 'dimension',
        dimension: 'global',
        hierarchy: [
          { id: 'global', dimension: 'global' },
          { id: 'department', dimension: 'department' },
        ],
      },
      { id: 'child', type: 'dimension', dimension: 'child', dependsOn: 'org' },
      { id: 'grandchild', type: 'dimension', dimension: 'grandchild', dependsOn: 'child' },
    ];
    const state = createFilterState(
      new Map([
        ['child', { type: 'dimension', dimension: 'child', values: ['a'] }],
        ['grandchild', { type: 'dimension', dimension: 'grandchild', values: ['b'] }],
      ]),
      declarations,
    );
    let current: import('../src/filter-state').FilterValues = new Map();
    let calls = 0;
    state.subscribe((next): void => {
      current = next;
      calls++;
    });
    state.write('org', {
      type: 'dimension',
      dimension: 'department',
      level: 'department',
      values: [],
    });
    expect(current.get('org')).toEqual({
      type: 'dimension',
      dimension: 'department',
      level: 'department',
      values: [],
    });
    expect(current.has('child')).toBe(false);
    expect(current.has('grandchild')).toBe(false);
    expect(calls).toBe(2);
    const restored = createFilterState(undefined, declarations);
    restored.fromURL(state.toURL(), declarations);
    let value: unknown;
    restored.subscribe((next): FilterValue | undefined => (value = next.get('org')));
    expect(value).toEqual(current.get('org'));
  });

  it('an invalid child rejects the entire parent transaction and preserves the original descendant context', (): void => {
    const declarations: import('@metriccanvas/page/internal').FilterDeclaration[] = [
      { id: 'parent', type: 'dimension', dimension: 'parent' },
      { id: 'child', type: 'dimension', dimension: 'child', dependsOn: 'parent' },
    ];
    const state = createFilterState(
      new Map([['child', { type: 'dimension', dimension: 'child', values: ['old'] }]]),
      declarations,
    );
    const { pushes } = collect(state);
    state.writeMany([
      ['parent', { type: 'dimension', dimension: 'parent', values: ['new'] }],
      ['child', { type: 'boolean', value: true }],
    ]);
    expect(pushes).toHaveLength(1);
    expect(pushes.at(-1)?.has('parent')).toBe(false);
    expect(pushes.at(-1)?.get('child')).toEqual({
      type: 'dimension',
      dimension: 'child',
      values: ['old'],
    });
    expect(state.revision).toBe(0);
  });
});

describe('filter-state-modules', (): void => {
  type FilterValue = __m_FilterValue_2;
  type FilterValues = __m_FilterValues_2;
  function makeContext(
    declarations: readonly FilterDeclaration[],
    overrides: Partial<FilterStoreContext> = {},
  ): FilterStoreContext {
    const byId = new Map(declarations.map((declaration): [string, FilterDeclaration] => [declaration.id, declaration]));
    return {
      declarations,
      byId,
      dimensionOptions: new Map(),
      editing: {},
      skipUnrestrictedClearConfirmation: false,
      current: new Map(),
      lastTransition: null,
      baseline: new Map(),
      revision: 0,
      operationClock: new Date(2026, 6, 20),
      receipts: new Map(),
      preparation: new Set(),
      confirmation: new Set(),
      exclusions: new Set(),
      intersections: new Set(),
      subscribers: new Set(),
      ...overrides,
    };
  }

  describe('filter-state/normalize', (): void => {
    it('normalizes empty values to null and rejects invalid number ranges and unknown hierarchy levels', (): void => {
      const hierarchyDecl: FilterDeclaration = {
        id: 'org',
        type: 'dimension',
        dimension: 'global',
        hierarchy: [
          { id: 'global', dimension: 'global' },
          { id: 'office', dimension: 'office-code' },
        ],
      };

      expect(
        normalizeFilterValue({ type: 'dimension', dimension: 'region', values: [] }),
      ).toBeNull();
      expect(normalizeFilterValue({ type: 'search', query: '   ' })).toBeNull();
      expect(normalizeFilterValue({ type: 'numberRange' })).toBeNull();
      expect(normalizeFilterValue({ type: 'numberRange', from: 10, to: 5 })).toBeUndefined();
      expect(normalizeFilterValue({ type: 'numberRange', from: Number.NaN })).toBeUndefined();

      expect(
        normalizeFilterValue(
          { type: 'dimension', dimension: 'global', values: ['HQ'] },
          hierarchyDecl,
        ),
      ).toEqual({ type: 'dimension', dimension: 'global', level: 'global', values: ['HQ'] });
      expect(
        normalizeFilterValue(
          { type: 'dimension', dimension: 'office-code', level: 'missing', values: ['A'] },
          hierarchyDecl,
        ),
      ).toBeUndefined();
    });

    it('compares filter values structurally including dimension level and time range mode', (): void => {
      expect(
        sameFilterValue(
          { type: 'dimension', dimension: 'geo', level: 'geo', values: ['A'] },
          { type: 'dimension', dimension: 'geo', level: 'office', values: ['A'] },
        ),
      ).toBe(false);
      expect(
        sameFilterValue(
          { type: 'timeRange', from: '2026-01-01', to: '2026-01-31', mode: 'day' },
          { type: 'timeRange', from: '2026-01-01', to: '2026-01-31', mode: 'month' },
        ),
      ).toBe(false);
      expect(sameFilterValue(undefined, null)).toBe(true);
    });

    it('applies conditional linked defaults only when the driver value actually changes', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'tier', type: 'dimension', dimension: 'tier' },
        {
          id: 'scope',
          type: 'dimension',
          dimension: 'scope',
          default: ['NA'],
          defaultWhen: { filter: 'tier', part: 'values', op: 'containsAny', values: ['VIP'] },
        },
      ];
      const current: FilterValues = new Map([
        ['tier', { type: 'dimension', dimension: 'tier', values: ['Standard'] }],
      ]);
      const normalized = new Map<string, FilterValue | null>([
        ['tier', { type: 'dimension', dimension: 'tier', values: ['VIP'] }],
      ]);

      applyLinkedDefaults(declarations, current, normalized);
      expect(normalized.get('scope')).toEqual({
        type: 'dimension',
        dimension: 'scope',
        values: ['NA'],
      });

      const unchanged = new Map<string, FilterValue | null>([
        ['tier', { type: 'dimension', dimension: 'tier', values: ['Standard'] }],
      ]);
      applyLinkedDefaults(declarations, current, unchanged);
      expect(unchanged.has('scope')).toBe(false);
    });

    it('validates initial filter values against declaration type and dimension options', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'region', type: 'dimension', dimension: 'region' },
      ];
      const byId = new Map(declarations.map((d): [string, FilterDeclaration] => [d.id, d]));

      expect((): Map<string, __m_FilterValue_2> =>
        initializeFilterValues(
          new Map([['region', { type: 'boolean', value: true }]]),
          declarations,
          byId,
          new Map(),
          {},
        ),
      ).toThrow('筛选器 region 初值不符合声明');

      expect((): Map<string, __m_FilterValue_2> =>
        initializeFilterValues(
          new Map([['region', { type: 'dimension', dimension: 'region', values: ['华北'] }]]),
          declarations,
          byId,
          new Map([['region', ['华东', '华南']]]),
          {},
        ),
      ).toThrow('筛选按钮组器 region 初值不在候选项中');
    });
  });

  describe('filter-state/gates', (): void => {
    it('cascades invalidation across dependencies, tracks intersection, and respects unrestricted clear', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'parent', type: 'dimension', dimension: 'parent' },
        {
          id: 'inter',
          type: 'dimension',
          dimension: 'inter',
          dependsOn: 'parent',
          candidateContext: { filterIds: ['parent'], reconcile: 'intersection' },
        },
        { id: 'optional-empty', type: 'dimension', dimension: 'opt', dependsOn: 'parent' },
        { id: 'selected-child', type: 'dimension', dimension: 'sel', dependsOn: 'parent' },
      ];
      const ctx = makeContext(declarations, {
        skipUnrestrictedClearConfirmation: true,
        current: new Map([
          ['selected-child', { type: 'dimension', dimension: 'sel', values: ['S1'] }],
        ]),
        receipts: new Map([
          ['inter', { status: 'ready', values: ['I1'] }],
          ['selected-child', { status: 'ready', values: ['S1'] }],
        ]),
      });
      const normalized = new Map<string, FilterValue | null>();

      invalidateDependents(ctx, ['parent'], normalized, false);

      expect(ctx.receipts.size).toBe(0);
      expect(ctx.intersections.has('inter')).toBe(true);
      expect(normalized.has('inter')).toBe(false);
      expect(normalized.get('optional-empty')).toBeNull();
      expect(ctx.confirmation.has('optional-empty')).toBe(false);
      expect(normalized.get('selected-child')).toBeNull();
      expect(ctx.confirmation.has('selected-child')).toBe(true);
    });

    it('processes each invalidation edge but propagates a shared child only once', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'tail', type: 'dimension', dimension: 'tail', dependsOn: 'shared' },
        {
          id: 'shared',
          type: 'dimension',
          dimension: 'shared',
          candidateContext: { filterIds: ['left'], reconcile: 'intersection' },
          clearOnChangeOf: ['right'],
        },
        { id: 'left', type: 'dimension', dimension: 'left', dependsOn: 'root' },
        { id: 'right', type: 'dimension', dimension: 'right', dependsOn: 'root' },
        {
          id: 'fallback',
          type: 'dimension',
          dimension: 'fallback',
          defaultWhen: { filter: 'left', part: 'values', op: 'containsAny', values: ['x'] },
        },
      ];
      const ctx = makeContext(declarations, { skipUnrestrictedClearConfirmation: true });
      const normalized = new Map<string, FilterValue | null>();
      invalidateDependents(ctx, ['root'], normalized, false);
      expect([...normalized.keys()]).toEqual(['left', 'right', 'shared', 'tail']);
      expect([...ctx.intersections]).toEqual([]);
      expect([...ctx.confirmation]).toEqual(['shared']);
      expect([...propagateBlockedFilters(new Set(['root']), declarations, new Set())]).toEqual([
        'root',
        'left',
        'right',
        'shared',
        'fallback',
        'tail',
      ]);
    });

    it('reconciles candidate receipts by keeping surviving values or requesting confirmation on total loss', (): void => {
      const declarations: FilterDeclaration[] = [
        {
          id: 'office',
          type: 'dimension',
          dimension: 'office',
          candidateContext: { filterIds: ['parent'], reconcile: 'intersection' },
        },
        { id: 'team', type: 'dimension', dimension: 'team', dependsOn: 'office' },
      ];
      const ctx = makeContext(declarations, {
        current: new Map([
          ['office', { type: 'dimension', dimension: 'office', values: ['O1', 'O2'] }],
          ['team', { type: 'dimension', dimension: 'team', values: ['T1'] }],
        ]),
        intersections: new Set(['office']),
      });

      const partial = applyCandidateReceipt(ctx, 'office', 'ready', ['O2', 'O3']);
      expect(partial?.get('office')).toEqual({
        type: 'dimension',
        dimension: 'office',
        values: ['O2'],
      });
      expect(partial?.has('team')).toBe(false);
      expect(ctx.confirmation.has('office')).toBe(false);
      expect(ctx.confirmation.has('team')).toBe(true);
      expect(ctx.revision).toBe(1);

      ctx.current = requiredFixture(partial, 'partial state');
      const lost = reconcileCandidateReceipt(ctx, 'office', ['O9']);
      expect(lost?.has('office')).toBe(false);
      expect(ctx.confirmation.has('office')).toBe(true);
      expect(ctx.revision).toBe(2);
    });

    it('propagates blocked filters through execution dependencies while excluding overridden filters', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'a', type: 'dimension', dimension: 'a' },
        { id: 'b', type: 'dimension', dimension: 'b', dependsOn: 'a' },
        { id: 'c', type: 'dimension', dimension: 'c', dependsOn: 'b' },
      ];
      expect([...propagateBlockedFilters(new Set(['a']), declarations, new Set(['b']))]).toEqual([
        'a',
      ]);
      expect([...propagateBlockedFilters(new Set(['a']), declarations, new Set())]).toEqual([
        'a',
        'b',
        'c',
      ]);

      const ctx = makeContext(declarations, {
        editing: { candidates: true },
        current: new Map([['a', { type: 'dimension', dimension: 'a', values: ['X'] }]]),
      });
      expect([...computeBlockedFilters(ctx)]).toEqual(['a', 'b', 'c']);
    });
  });

  describe('filter-state/url', (): void => {
    it('detects rolling finalization requests and explicit conditional dimension clears', (): void => {
      const rollingDecl: FilterDeclaration = {
        id: 'period',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        default: { mode: 'last12Months', finalizationName: '经营数据' },
        urlParams: { value: 'period', from: 'from', to: 'to' },
      };
      expect(
        requestsRollingFinalization(rollingDecl, new URLSearchParams('period=last12Months')),
      ).toBe(true);
      expect(
        requestsRollingFinalization(
          rollingDecl,
          new URLSearchParams('period=last12Months&from=2025-07&to=2026-06'),
        ),
      ).toBe(false);

      const conditionalDecl: FilterDeclaration = {
        id: 'scope',
        type: 'dimension',
        dimension: 'scope',
        default: ['NA'],
        defaultWhen: { filter: 'tier', part: 'values', op: 'containsAny', values: ['VIP'] },
      };
      expect(
        hasExplicitDimensionClear(conditionalDecl, new URLSearchParams('scope='), 'scope'),
      ).toBe(true);
      expect(
        hasExplicitDimensionClear(conditionalDecl, new URLSearchParams('scope=NA'), 'scope'),
      ).toBe(false);
    });

    it('restores URL values while preserving urlParams=false filters and single-select fallbacks', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'local', type: 'dimension', dimension: 'local', urlParams: false },
        {
          id: 'single',
          type: 'dimension',
          dimension: 'single',
          selection: { mode: 'single' },
          default: ['A'],
        },
        { id: 'keyword', type: 'search' },
      ];
      const ctx = makeContext(declarations, {
        current: new Map([
          ['local', { type: 'dimension', dimension: 'local', values: ['L1'] }],
          ['single', { type: 'dimension', dimension: 'single', values: ['B'] }],
        ]),
      });

      const restored = resolveURLRestoreValues(
        ctx,
        '?single=X&single=Y&keyword=cloud',
        declarations,
      );
      expect(restored.get('local')).toEqual({
        type: 'dimension',
        dimension: 'local',
        values: ['L1'],
      });
      expect(restored.get('single')).toEqual({
        type: 'dimension',
        dimension: 'single',
        values: ['B'],
      });
      expect(restored.get('keyword')).toEqual({ type: 'search', query: 'cloud' });

      const serialized = filterSearch(restored, declarations);
      expect(parseFilterSearch(serialized, declarations).get('keyword')).toEqual({
        type: 'search',
        query: 'cloud',
      });
    });
  });

  describe('filter-state/commit', (): void => {
    it('expands reset and restore intents over baseline and known declarations', (): void => {
      const declarations: FilterDeclaration[] = [
        { id: 'a', type: 'boolean' },
        { id: 'b', type: 'search' },
      ];
      const ctx = makeContext(declarations, {
        baseline: new Map([['a', { type: 'boolean', value: true }]]),
        current: new Map([
          ['a', { type: 'boolean', value: false }],
          ['b', { type: 'search', query: 'hi' }],
        ]),
      });

      expect(expandIntentChanges(ctx, { type: 'reset', baseline: 'initial' })).toEqual([
        ['a', { type: 'boolean', value: true }],
        ['b', null],
      ]);
    });

    it('rejects edits in readOnly mode without mutating state while permitting trusted restores', (): void => {
      const declarations: FilterDeclaration[] = [{ id: 'flag', type: 'boolean' }];
      const ctx = makeContext(declarations, {
        editing: { readOnly: (): true => true, now: (): Date => new Date(2026, 6, 21) },
        confirmation: new Set(['flag']),
      });

      const rejected = applyCommitTransition(ctx, {
        type: 'set',
        filterId: 'flag',
        value: { type: 'boolean', value: true },
      });
      expect(rejected.ok).toBe(false);
      expect(ctx.revision).toBe(0);
      expect(ctx.confirmation.has('flag')).toBe(true);

      const restored = applyCommitTransition(ctx, {
        type: 'restore',
        values: new Map([['flag', { type: 'boolean', value: true }]]),
      });
      expect(restored.ok).toBe(true);
      if (restored.ok) {
        expect(restored.changedIds).toEqual(['flag']);
        expect(restored.next?.get('flag')).toEqual({ type: 'boolean', value: true });
      }
      expect(ctx.revision).toBe(1);
      expect(ctx.confirmation.has('flag')).toBe(false);
    });
  });
});

describe('filter-history', (): void => {
  type FilterValues = __m_FilterValues_3;
  const values = (v: string): FilterValues =>
    new Map([['region', { type: 'dimension', dimension: 'region', values: [v] }]]);
  const context = {
    actorId: 'alice',
    workspaceId: 'workspace',
    targetMetadata: 'metadata',
    clientId: 'instance-a',
  };
  const flush = (): Promise<unknown> => new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
  it('每次变更记录固定归属/独立操作键，乱序回执不覆盖最新状态，失败不改筛选', async (): Promise<void> => {
    const requests: LastFilterRequest[] = [];
    const status: LastFilterStatus[] = [];
    const pending: Array<(r: unknown) => void> = [];
    const recorder = createLastFilterRecorder(
      context,
      {
        recordLastFilters: (r): Promise<unknown> => {
          requests.push(r);
          return new Promise((resolve): number => pending.push(resolve));
        },
      },
      (s): number => status.push(s),
    );
    const first = values('EU');
    const second = values('NA');
    recorder.record(first);
    recorder.record(second);
    await flush();
    expect(requests.map((r): number => r.clientSequence)).toEqual([1, 2]);
    expect(requests[0].operationId).not.toBe(requests[1].operationId);
    expect(requests.every((r): boolean => r.actorId === 'alice' && r.targetMetadata === 'metadata')).toBe(
      true,
    );
    pending[1]({ status: 'recorded', operationId: requests[1].operationId, clientSequence: 2 });
    await flush();
    pending[0]({ status: 'recorded', operationId: requests[0].operationId, clientSequence: 1 });
    await flush();
    expect(status).toEqual([{ clientSequence: 2, status: 'recorded' }]);
    recorder.record(second);
    await flush();
    pending[2]({ status: 'recorded', operationId: 'wrong', clientSequence: 3 });
    await flush();
    expect(status.at(-1)).toEqual({ clientSequence: 3, status: 'failed' });
    expect(second).toEqual(values('NA'));
    recorder.dispose();
  });
  it('身份/实例切换隔离序列，卸载取消且迟到结果不通知新身份', async (): Promise<void> => {
    const requests: LastFilterRequest[] = [];
    const signals: AbortSignal[] = [];
    const statuses: LastFilterStatus[] = [];
    let resolve!: (r: unknown) => void;
    const old = createLastFilterRecorder(
      context,
      {
        recordLastFilters: (r, signal): Promise<unknown> => {
          requests.push(r);
          signals.push(requiredFixture(signal, 'abort signal'));
          return new Promise((done): void => {
            resolve = done;
          });
        },
      },
      (s): number => statuses.push(s),
    );
    old.record(values('EU'));
    await flush();
    old.dispose();
    old.record(values('IGNORED'));
    const next = createLastFilterRecorder(
      { ...context, actorId: 'bob', clientId: 'instance-b' },
      {
        recordLastFilters: async (r): Promise<{ status: string; operationId: string; clientSequence: number }> => {
          requests.push(r);
          return {
            status: 'recorded',
            operationId: r.operationId,
            clientSequence: r.clientSequence,
          };
        },
      },
      (s): number => statuses.push(s),
    );
    next.record(values('NA'));
    await flush();
    resolve({ status: 'recorded', operationId: requests[0].operationId, clientSequence: 1 });
    await flush();
    expect(signals[0].aborted).toBe(true);
    expect(requests.map((r): Array<string | number> => [r.actorId, r.clientId, r.clientSequence])).toEqual([
      ['alice', 'instance-a', 1],
      ['bob', 'instance-b', 1],
    ]);
    expect(statuses).toEqual([{ clientSequence: 1, status: 'recorded' }]);
    next.dispose();
  });
  it('默认无历史能力如实报告，不重试/回滚；同步端口异常也隔离', async (): Promise<void> => {
    const status: LastFilterStatus[] = [];
    const missing = createLastFilterRecorder(context, undefined, (s): number => status.push(s));
    missing.record(values('EU'));
    const failure = createLastFilterRecorder(
      context,
      {
        recordLastFilters(): never {
          throw new Error('offline');
        },
      },
      (s): number => status.push(s),
    );
    failure.record(values('NA'));
    await flush();
    expect(status.map((s): 'unavailable' | 'recorded' | 'failed' => s.status)).toEqual(['unavailable', 'failed']);
    missing.dispose();
    failure.dispose();
  });
});

describe('chart-filter-state', (): void => {
  it('keeps closed single-choice values independent through writes and URL restoration', (): void => {
    const declarations: FilterDeclaration[] = ['one', 'two'].map((id): { id: string; type: 'dimension'; dimension: string; default: string[] } => ({
      id,
      type: 'dimension',
      dimension: 'region',
      default: ['CN'],
    }));
    const options = new Map([
      ['one', ['CN', 'OVERSEAS']],
      ['two', ['CN', 'OVERSEAS']],
    ]);
    const state = createFilterState(initialFilterValues(declarations), declarations, options);
    const current = (): FilterValues => {
      let values: FilterValues = new Map();
      const stop = state.subscribe((value): void => {
        values = value;
      });
      stop();
      return values;
    };
    const dimensionValues = (id: string): string[] | undefined =>
      (current().get(id) as { values?: string[] } | undefined)?.values;
    state.write('one', { type: 'dimension', dimension: 'region', values: ['OVERSEAS'] });
    expect(dimensionValues('one')).toEqual(['OVERSEAS']);
    expect(dimensionValues('two')).toEqual(['CN']);
    for (const values of [[], ['CN', 'OVERSEAS'], ['unknown']]) {
      state.write('one', { type: 'dimension', dimension: 'region', values });
    }
    state.write('one', null);
    state.writeMany([['one', { type: 'dimension', dimension: 'region', values: ['unknown'] }]]);
    expect(dimensionValues('one')).toEqual(['OVERSEAS']);
    state.fromURL('one=unknown&two=OVERSEAS', declarations);
    expect(dimensionValues('one')).toEqual(['OVERSEAS']);
    expect(dimensionValues('two')).toEqual(['OVERSEAS']);
  });
});

describe('filter-group-export', (): void => {
  it('static export renders the captured option label without interactive buttons', async (): Promise<void> => {
    const entry = fileURLToPath(
      new URL('../../runtime-ui/src/dashboard/FilterGroup.svelte', import.meta.url),
    );
    const require = createRequire(import.meta.url);
    const bundled = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      conditions: ['svelte'],
      external: ['svelte', 'svelte/*'],
      plugins: [
        {
          name: 'svelte-server',
          setup(plugin): void {
            plugin.onLoad({ filter: /\.svelte$/ }, (args): { contents: string; loader: 'js' } => ({
              contents: compile(readFileSync(args.path, 'utf8'), {
                generate: 'server',
                filename: args.path,
              }).js.code,
              loader: 'js',
            }));
          },
        },
      ],
    });
    const compiled = bundled.outputFiles[0].text;
    const code = compiled.replace(
      /(?<quote>['"])(?<specifier>svelte(?:\/[^'"]+)?)\k<quote>/g,
      (_match, _quote: string, specifier: string): string =>
        JSON.stringify(pathToFileURL(require.resolve(specifier)).href),
    );
    const componentUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
    const { default: filterGroupComponent } = (await import(componentUrl)) as {
      default: Component<Record<string, unknown>>;
    };
    for (const display of ['buttons', 'select']) {
      const control = {
        display,
        align: 'right',
        filterId: 'region',
        options: [
          { label: '中国区', value: 'CN' },
          { label: '海外', value: 'OVERSEAS' },
        ],
      };
      const exported = render(filterGroupComponent, {
        props: {
          control,
          value: 'OVERSEAS',
          label: '区域',
          exportMode: true,
          onchange: (): never => {
            throw Error('static export must not write state');
          },
        },
      });
      expect(exported.body).toContain('海外');
      expect(exported.body).not.toContain('中国区');
      expect(exported.body).toContain('data-filter-group-selection');
      expect(exported.body).not.toContain('<button');
      expect(exported.body).not.toContain('listbox');
    }
    const frozen = render(filterGroupComponent, {
      props: {
        control: { filterId: 'org', display: 'select' },
        label: '组织',
        exportMode: true,
        onchange: (): void => {},
        source: {
          declaration: { id: 'org', type: 'dimension', dimension: 'org', display: 'tree' },
          values: ['north', 'shanghai'],
          candidates: {
            status: 'ready',
            candidates: [
              { value: 'north', label: '北区' },
              { value: 'shanghai', label: '上海', parentValue: 'north' },
            ],
          },
          onchange: (): never => {
            throw Error('frozen');
          },
          onretry: (): never => {
            throw Error('frozen');
          },
        },
      },
    });
    expect(frozen.body).toContain('北区、上海');
    expect(frozen.body).not.toContain('<button');
  });
});

describe('filter-group-presentation', (): void => {
  const document: unknown = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  function page(): Page {
    const result = parsePage(document);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  it('uses the shared presentation policy, leaves filter values intact, and restores the original choice', (): void => {
    const p = page();
    const state = createFilterState(
      initialFilterValues(p.filters ?? []),
      p.filters,
      filterGroupOptions(p),
    );
    let filters: FilterValues = initialFilterValues(p.filters ?? []);
    const stop = state.subscribe((value): FilterValues => (filters = value));
    const program = compilePresentation(p);
    const current = (): Presentation => program.evaluate({ filters });
    state.write('fgs-channel', {
      type: 'dimension',
      dimension: 'chart_demo_region',
      values: ['OVERSEAS'],
    });
    state.write('scope', { type: 'dimension', dimension: 'scope', values: ['OVERSEAS'] });
    expect(current().component('channel-filter').eligible).toBe(false);
    expect(current().component('trend').eligible).toBe(false);
    expect(current().component('orders-metric').eligible).toBe(true);
    expect(filters.get('fgs-channel')).toMatchObject({ values: ['OVERSEAS'] });
    state.write('scope', { type: 'dimension', dimension: 'scope', values: ['DOMESTIC'] });
    expect(current().component('channel-filter').eligible).toBe(true);
    expect(filters.get('fgs-channel')).toMatchObject({ values: ['OVERSEAS'] });
    stop();
  });
  it('combines declaration and component gates, and lets an ancestor hide the nested control', (): void => {
    const p = page();
    const declarations = requiredFixture(p.filters, 'filter declarations');
    const channel = declarations.find((filter): boolean => filter.id === 'fgs-channel');
    requiredFixture(channel, 'channel filter').visible = false;
    const filters = initialFilterValues(p.filters ?? []);
    expect(compilePresentation(p).evaluate({ filters }).component('channel-filter').eligible).toBe(
      false,
    );
    const card = requiredFixture(
      p.sections.find((section): boolean => section.id === 'nested'),
      'page section',
    ).components[0];
    card.visibleWhen = { permission: 'card' };
    expect(compilePresentation(p).evaluate({ filters }).component('card-filter').eligible).toBe(
      false,
    );
  });
});
