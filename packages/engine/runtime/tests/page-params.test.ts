import { describe, expect, it, vi } from 'vitest';
import {
  type ExecutionBootstrap,
  resolvePageParams,
  pageParamSearch,
  parseFilterSearch,
  createFilterState,
  type ExecutionRequest,
  initializePageParams,
  navigationHref,
  orchestrate,
  prepareExecution,
  initialFilterValues,
} from '../src';
import { readFileSync } from 'node:fs';
import { effectiveDqeItem } from '@metriccanvas/data-execution/dqe';
import { parsePage, resolvePageParams as resolveDocument } from '@metriccanvas/page';
import {
  type JsonObject,
  type JsonValue,
  type Page,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import legacy from '../../../page/fixtures/contract-valid/dimension-params-page.json';
import fixture from '../../../page/fixtures/contract-valid/inline-params-page.json';
import {
  initializePageParams as __m_initializePageParams_2,
  resolvePageParams as __m_resolvePageParams_2,
} from '../src/page-params';
import { type FixtureBatch, requiredFixture } from './required-fixture';
import type { PageDataSnapshots } from '../src/orchestrator';

type EmptyExecutionEntry = [string, FixtureBatch<never> & { status: string; conditionKey: string }];

describe('page-params', (): void => {
  const declarations = [
    { id: 'code', type: 'string', required: true },
    { id: 'count', type: 'number', required: false },
    { id: 'flag', type: 'boolean', required: false },
  ] as const;
  describe('普通页面参数', (): void => {
    it('按声明解析数值布尔，特殊字符只解码一次', (): void => {
      const values = new Map<string, string | number | boolean>([
        ['code', 'A&?/% +中文'],
        ['count', 0],
        ['flag', false],
      ]);
      expect(resolvePageParams(pageParamSearch(values), declarations).values).toEqual(values);
    });
    it('缺值由接收方处理；声明默认值继续有效', (): void => {
      expect(resolvePageParams('', declarations).missing).toEqual(['code']);
      expect(
        resolvePageParams('', [
          { id: 'code', type: 'string', required: true, default: 'demo' },
        ]).values.get('code'),
      ).toBe('demo');
      expect(resolvePageParams('count=NaN&flag=yes&code=', declarations).values.size).toBe(0);
    });
    it('p: 不再是编码前缀，普通字符串保持原义', (): void => {
      expect(resolvePageParams('code=p%3AABC', declarations).values.get('code')).toBe('p:ABC');
      expect(resolvePageParams('code=first&code=second', declarations).values.get('code')).toBe(
        'first',
      );
    });
    it('筛选只消费自身声明，与页面参数隔离', (): void => {
      expect(
        parseFilterSearch('code=A001&region=SH', [
          { id: 'region', type: 'dimension', dimension: 'region' },
        ]),
      ).toEqual(new Map([['region', { type: 'dimension', dimension: 'region', values: ['SH'] }]]));
    });
  });

  describe('resolvePageParams 边界行为', (): void => {
    it('分组路径参数保留已有 value、覆盖合法 URL 且拒绝非法/重复标量', (): void => {
      const grouped = [
        {
          id: 'dim',
          type: 'dimension' as const,
          multiple: true,
          required: true,
          path: '/params/query/dimensions/0',
          value: ['CN'],
        },
        {
          id: 'period',
          type: 'timeRange' as const,
          required: true,
          granularity: 'month' as const,
          path: '/params/query/times/0',
          value: { start: '2026-01', end: '2026-03' },
        },
        {
          id: 'num',
          type: 'number' as const,
          required: false,
          path: '/params/display/0',
          value: 10,
        },
        { id: 'opt', type: 'string' as const, required: false, path: '/params/display/1' },
        { id: 'req', type: 'string' as const, required: true, path: '/params/display/2' },
      ];
      const base = resolvePageParams('', grouped);
      expect(base.values.get('dim')).toEqual(['CN']);
      expect(base.values.get('period')).toEqual({ start: '2026-01', end: '2026-03' });
      expect(base.values.get('num')).toBe(10);
      expect(base.missing).toEqual(['req']);

      const overridden = resolvePageParams(
        'dim=US&dim=EU&period=2026-04..2026-06&num=25&opt=ok&req=v',
        grouped,
      );
      expect(overridden.missing).toEqual([]);
      expect(overridden.values.get('dim')).toEqual(['US', 'EU']);
      expect(overridden.values.get('period')).toEqual({ start: '2026-04', end: '2026-06' });
      expect(overridden.values.get('num')).toBe(25);

      const invalid = resolvePageParams(
        'period=2026-01..2026-02..2026-03&num=1&num=2&req=',
        grouped,
      );
      expect(invalid.missing).toEqual(['period', 'num', 'req']);
      expect(resolvePageParams('dim=CN&period=2026-05&num=NaN&req=v', grouped).missing).toEqual([
        'num',
      ]);
    });

    it('无路径的固定值与 timeRange 参数不可被 URL 覆盖且返回克隆值', (): void => {
      const fixedObj = { start: '2026-01', end: '2026-06' };
      const decls = [
        {
          id: 'fixedRange',
          type: 'timeRange' as const,
          required: true,
          granularity: 'month' as const,
          value: fixedObj,
        },
        {
          id: 'optRange',
          type: 'timeRange' as const,
          required: false,
          granularity: 'month' as const,
        },
        {
          id: 'reqRange',
          type: 'timeRange' as const,
          required: true,
          granularity: 'month' as const,
        },
        {
          id: 'badFixed',
          type: 'number' as const,
          required: false,
          value: 'not-num' as unknown as number,
        },
      ];
      const resolved = resolvePageParams('fixedRange=2026-09..2026-10', decls);
      expect(resolved.missing).toEqual(['reqRange', 'badFixed']);
      const got = resolved.values.get('fixedRange') as { start: string; end: string };
      expect(got).toEqual(fixedObj);
      got.start = '2099-01';
      expect(fixedObj.start).toBe('2026-01');
    });

    it('time 参数拒绝重复键与非法输入且不回退默认值', (): void => {
      const timeDecls = [
        {
          id: 'm1',
          type: 'time' as const,
          required: false,
          granularity: 'month' as const,
          default: '2026-01',
        },
        { id: 'm2', type: 'time' as const, required: false, granularity: 'month' as const },
        { id: 'm3', type: 'time' as const, required: true, granularity: 'month' as const },
      ];
      const defaults = resolvePageParams('', timeDecls);
      expect(defaults.values.get('m1')).toBe('2026-01');
      expect(defaults.missing).toEqual(['m3']);

      const overridden = resolvePageParams('m1=2026-02&m3=2026-03', timeDecls);
      expect(overridden.values.get('m1')).toBe('2026-02');
      expect(overridden.missing).toEqual([]);

      expect(resolvePageParams('m1=2026-02&m1=2026-03&m3=bad', timeDecls).missing).toEqual([
        'm1',
        'm3',
      ]);
      expect(resolvePageParams('m1=bad&m3=2026-03', timeDecls).missing).toEqual(['m1']);
    });

    it('strict 与非 strict 模式对维度多值及非法标量的处理区分明确', (): void => {
      const decls = [
        { id: 'tags', type: 'dimension' as const, multiple: true, required: true },
        {
          id: 'one',
          type: 'dimension' as const,
          multiple: false,
          required: false,
          default: ['A'],
        },
        { id: 'optNum', type: 'number' as const, required: false, default: 5 },
      ];
      const ok = resolvePageParams('tags=x&tags=y&one=B&optNum=9', decls, { strict: true });
      expect(ok.missing).toEqual([]);
      expect(ok.values.get('tags')).toEqual(['x', 'y']);
      expect(ok.values.get('one')).toBe('B');

      const nonStrict = resolvePageParams('tags=x&one=A&one=B&optNum=NaN', decls);
      expect(nonStrict.missing).toEqual([]);
      expect(nonStrict.values.get('one')).toEqual(['A']);
      expect(nonStrict.values.get('optNum')).toBe(5);

      const strict = resolvePageParams('tags=x&one=A&one=B&optNum=NaN', decls, { strict: true });
      expect(strict.missing).toEqual(['one', 'optNum']);
      expect(resolvePageParams('', decls).missing).toEqual(['tags']);
    });
  });
});

describe('grouped-params', (): void => {
  type GroupedDocument =
    typeof import('../../../page/fixtures/contract-valid/grouped-params-page.json');
  type GroupedTime = GroupedDocument['params']['query']['times'][number];
  type GroupedFixture = Omit<GroupedDocument, 'params'> & {
    params: {
      query: Omit<GroupedDocument['params']['query'], 'times'> & {
        times: Array<Omit<GroupedTime, 'start' | 'end'> & { start?: string; end?: string }>;
      };
    };
  };

  const document = (): GroupedFixture =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/grouped-params-page.json', 'utf8'),
    );
  function parse(raw: unknown): Page {
    const result = parsePage(raw);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  it('区间原样用与基准点派生同页共存，窗口重合的查询去重，同值初始化保留初始行', async (): Promise<void> => {
    const raw = document();
    const before = JSON.stringify(raw);
    const page = parse(raw);
    const inputs = resolvePageParams('', page.params ?? []);
    expect(inputs.missing).toEqual([]);
    expect(resolvePageParams(pageParamSearch(inputs.values), page.params ?? []).values).toEqual(
      inputs.values,
    );
    const source = page.dataSources.current.source;
    if (source.type === 'query') {
      source.initial = { capturedAt: '2026-01-01T00:00:00Z', rows: [] };
    }
    const loaded = initializePageParams(page, inputs.values);
    expect(loaded.dataSources.current.source).toHaveProperty('initial');
    // Query de-duplication below is exercised without a cached first screen.
    if (loaded.dataSources.current.source.type === 'query') {
      delete loaded.dataSources.current.source.initial;
    }
    const requests: EffectiveQuery[] = [];
    const stop = orchestrate(
      loaded,
      {
        fetchData: async (q): Promise<FixtureBatch<never>> => {
          requests.push(q);
          return { rows: [], totalCount: 0 };
        },
      },
      createFilterState(),
    ).subscribe((): void => {});
    try {
      // 7 个数据源、5 个请求:to-date 与 legacy-to-date 在 2026-06 上与 current 同区间，被去重。
      await vi.waitFor((): void => expect(requests).toHaveLength(5));
      const filters = requests.map(effectiveDqeItem).map((item): JsonValue => item.filter);
      for (const time of [
        // 区间原样用
        { period: 'month', is_aggregate: true, start: '2026-01', end: '2026-06' },
        // lastN 12 个月
        { period: 'month', is_aggregate: false, start: '2025-07', end: '2026-06' },
        // 所在整年
        { period: 'month', is_aggregate: true, start: '2026-01', end: '2026-12' },
        // 上一整年
        { period: 'month', is_aggregate: false, start: '2025-01', end: '2025-12' },
        // 月初至基准期
        { period: 'month', is_aggregate: false, start: '2026-06', end: '2026-06' },
      ]) {
        expect(filters).toContainEqual(expect.objectContaining({ time }));
      }
      for (const filter of filters) {
        expect(filter).toMatchObject({
          dims: [{ dim_name: 'region', dim_value_list: ['中国地区部'] }],
        });
      }
      expect(JSON.stringify(requests)).not.toContain('"param"');
      expect(JSON.stringify(requests)).not.toContain('"window"');
      expect(JSON.stringify(raw)).toBe(before);
    } finally {
      stop();
    }
  });
  it('缺值模板阻止执行，URL只覆盖指定时间，非法时间不回退', (): void => {
    const raw = document();
    for (const time of raw.params.query.times) {
      delete time.start;
      delete time.end;
    }
    const page = parse(raw);
    const declarations = page.params ?? [];
    const inputs = resolvePageParams('', declarations);
    expect(inputs.missing).toEqual(['report-period', 'report-month']);
    expect((): Page => initializePageParams(page, inputs.values)).toThrow();
    const filled = parse(document());
    const values = resolvePageParams('report-period=2027-01..2027-06', filled.params ?? []);
    expect(values.values.get('report-month')).toEqual({ start: '2026-06', end: '2026-06' });
    expect(values.values.get('report-period')).toEqual({ start: '2027-01', end: '2027-06' });
    // 基准点在 URL 里是一个裸月份,不是退化成 `2026-03..2026-03` 的区间。
    const point = resolvePageParams('report-month=2026-03', filled.params ?? []);
    expect(point.values.get('report-month')).toEqual({ start: '2026-03', end: '2026-03' });
    expect(pageParamSearch(point.values)).toContain('report-month=2026-03');
    for (const value of [
      '',
      '2026-13..2027-01',
      '2027-06..2027-01',
      '2027-01..2027-03..2027-06',
      'null',
    ]) {
      const bad = resolvePageParams(
        `report-period=${encodeURIComponent(value)}`,
        filled.params ?? [],
      );
      expect(bad.missing).toEqual(['report-period']);
      expect(bad.values.has('report-period')).toBe(false);
    }
  });

  it('导航可携带独立时间区间且返回同一实际值', (): void => {
    const page = parse(document());
    const values = resolvePageParams('', page.params ?? []).values;
    const href = navigationHref(
      { href: '/report', query: { 'report-period': { source: 'param', id: 'report-period' } } },
      new Map(),
      values,
    );
    const next = resolvePageParams(new URL(href, 'https://example.test').search, page.params ?? []);
    expect(next.values.get('report-period')).toEqual(values.get('report-period'));
  });

  it('可信执行回执可覆盖两组时间且必须完整提供，快照消费不重查', async (): Promise<void> => {
    const raw = document();
    const request: ExecutionRequest = {
      target: { kind: 'draft', ref: { pageId: raw.id, revisionId: 'r1', resourceId: 'metadata' } },
      operationId: 'grouped-execution',
      explicitInputs: {},
    };
    const actual = {
      region: ['上海地区部'],
      'report-period': { start: '2027-01', end: '2027-06' },
      'report-month': { start: '2027-06', end: '2027-06' },
    };
    const response = {
      status: 'success',
      target: request.target,
      operationId: request.operationId,
      executionId: 'e1',
      conditionKey: 'c1',
      document: raw,
      appliedInputs: actual,
      filterValues: {},
      dataSources: Object.fromEntries(
        Object.keys(raw.dataSources).map((id): EmptyExecutionEntry => [
          id,
          { status: 'success', rows: [], totalCount: 0, conditionKey: 'c1' },
        ]),
      ),
    };
    const bootstrap = prepareExecution(request, response);
    const parsed = parsePage(raw, { textValues: { values: bootstrap.params } });
    if (!parsed.ok) {
      throw new Error('invalid');
    }
    expect(JSON.stringify(parsed.page.sections)).toContain('2027-01 至 2027-06');
    const loaded = initializePageParams(parsed.page, bootstrap.params);
    const fetchData = vi.fn(async (): Promise<FixtureBatch<never>> => ({ rows: [], totalCount: 0 }));
    const stop = orchestrate(
      loaded,
      { fetchData },
      createFilterState(),
      undefined,
      bootstrap,
    ).subscribe((): void => {});
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
    expect(fetchData).not.toHaveBeenCalled();
    stop();
    const missing = {
      ...response,
      appliedInputs: { region: actual.region, 'report-period': actual['report-period'] },
    };
    expect((): ExecutionBootstrap => prepareExecution(request, missing)).toThrow();
  });
});

describe('param-initialization', (): void => {
  const document = (): typeof import('../../../page/fixtures/contract-valid/dimension-params-page.json') =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/dimension-params-page.json', 'utf8'),
    );
  it('参数仅初始化：部分共享/缺值/文本保留，后续修改与清空筛选不复活初值', async (): Promise<void> => {
    const raw = document();
    const before = JSON.stringify(raw);
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('?regions=EU&regions=NA', parsed.page.params ?? []);
    const page = initializePageParams(parsed.page, params.values);
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const queries: Array<{ filter: { dims?: unknown[] } }> = [];
    const stream = orchestrate(
      page,
      {
        fetchData: async (q): Promise<FixtureBatch<{ region: string; gmv: number }>> => {
          queries.push(effectiveDqeItem(q) as { filter: { dims?: unknown[] } });
          return {
            rows: [{ region: JSON.stringify(effectiveDqeItem(q).filter), gmv: 1 }],
            totalCount: 1,
          };
        },
      },
      filters,
    );
    let snapshots: import('../src').PageDataSnapshots = new Map();
    const dispose = stream.subscribe((s): void => {
      snapshots = s;
    });
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    expect(queries).toHaveLength(3);
    expect(
      queries.some(
        (q): boolean =>
          JSON.stringify(q.filter.dims) ===
          JSON.stringify([{ dim_name: 'region', dim_value_list: ['EU', 'NA'] }]),
      ),
    ).toBe(true);
    filters.write('region-filter', { type: 'dimension', dimension: 'region', values: ['APAC'] });
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    expect(queries.at(-1)?.filter.dims).toEqual([{ dim_name: 'region', dim_value_list: ['APAC'] }]);
    filters.write('region-filter', null);
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
    const sales = snapshots.get('sales');
    if (sales?.status !== 'ready') {
      throw Error('expected ready sales snapshot');
    }
    expect(JSON.parse(String(sales.rows[0].region)).dims).toEqual([]);
    expect(page.dataSources.shared.source.type).toBe('query');
    expect(JSON.stringify(raw)).toBe(before);
    dispose();
  });
  it('多值URL使用重复键；缺值和畸形输入遵循required/default，旧标量不变', (): void => {
    const multi = [{ id: 'regions', type: 'dimension', multiple: true, required: true }] as const;
    expect(resolvePageParams('', multi).missing).toEqual(['regions']);
    expect(resolvePageParams('regions=&regions=EU', multi).missing).toEqual(['regions']);
    expect(resolvePageParams('regions=EU&regions=EU', multi).missing).toEqual(['regions']);
    const values = new Map([['regions', ['A&B', 'C,D']]]);
    expect(resolvePageParams(pageParamSearch(values), multi).values).toEqual(values);
    expect(
      resolvePageParams('regions=EU&regions=NA', [{ ...multi[0], multiple: false }]).missing,
    ).toEqual(['regions']);
    expect(resolvePageParams('', [{ ...multi[0], required: false }]).values.size).toBe(0);
    expect(
      resolvePageParams('regions=', [{ ...multi[0], default: ['APAC'] }]).values.get('regions'),
    ).toEqual(['APAC']);
  });
  it('响应式维度初值在进入请求快照前归运行态所有，不保留页面数组代理', async (): Promise<void> => {
    const parsed = parsePage(document());
    if (!parsed.ok) {
      throw new Error('fixture');
    }
    const params = resolvePageParams('?regions=EU&regions=NA', parsed.page.params ?? []);
    const page = initializePageParams(parsed.page, params.values);
    const declaration = requiredFixture(page.filters, 'filter declarations')[0];
    if (declaration.type !== 'dimension') {
      throw new Error('dimension');
    }
    const pageDefaults = new Proxy(['EU', 'NA'], {});
    declaration.default = pageDefaults;
    const values = initialFilterValues(page.filters ?? []);
    const state = createFilterState(values);
    const stream = orchestrate(
      page,
      {
        fetchData: async (): Promise<FixtureBatch<{ region: string; gmv: number }>> => ({
          rows: [{ region: 'EU|NA', gmv: 1 }],
          totalCount: 1,
        }),
      },
      state,
    );
    let snapshots: import('../src').PageDataSnapshots = new Map();
    const dispose = stream.subscribe((value): PageDataSnapshots => (snapshots = value));
    try {
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(snapshots.get('sales')).toMatchObject({
        status: 'ready',
        rows: [{ region: 'EU|NA' }],
      });
      const selected = values.get('region-filter');
      if (selected?.type !== 'dimension') {
        throw new Error('value');
      }
      selected.values.push('APAC');
      expect(pageDefaults).toEqual(['EU', 'NA']);
    } finally {
      dispose();
    }
  });
});

describe('inline-param-initialization', (): void => {
  const initializePageParams = __m_initializePageParams_2;
  const resolvePageParams = __m_resolvePageParams_2;
  it('fails before a template can expose initial rows or produce a DQE request', (): void => {
    const raw = structuredClone(fixture) as typeof fixture & {
      dataSources: { tokens: { source: Record<string, unknown> } };
    };
    raw.dataSources.tokens.source.initial = {
      capturedAt: '2026-01-01T00:00:00Z',
      rows: [{ tokens: 99 }],
    };
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error('fixture');
    }
    expect((): Page => initializePageParams(parsed.page, new Map())).toThrow();
    const tokenSource = parsed.page.dataSources.tokens.source;
    if (tokenSource.type !== 'query') {
      throw Error('query');
    }
    expect((): JsonObject =>
      effectiveDqeItem({ ...tokenSource.query, fieldMappings: {}, filterValues: [] } as Parameters<
        typeof effectiveDqeItem
      >[0]),
    ).toThrow('未解析');
  });
  it('6.5 documents with legacy bindings inject each unfiltered predicate exactly once', (): void => {
    const raw = { ...structuredClone(legacy), schemaVersion: '6.5' };
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('', parsed.page.params ?? []);
    const initialized = initializePageParams(parsed.page, params.values);
    const sharedSource = initialized.dataSources.shared.source;
    if (sharedSource.type !== 'query') {
      throw Error('query');
    }
    expect(
      (
        requiredFixture(sharedSource.query.body, 'query body').dsl_list[0] as {
          filter: { dims: unknown[] };
        }
      ).filter.dims,
    ).toEqual([{ dim_name: 'region', dim_value_list: ['APAC'] }]);
  });
  it('rejects a query target owned by both an inline parameter and a filter', (): void => {
    const raw = structuredClone(fixture) as typeof fixture & {
      filters?: Array<Record<string, unknown>>;
      dataSources: { tokens: { source: { query: Record<string, unknown> } } };
    };
    raw.filters = [
      { id: 'region-filter', type: 'dimension', dimension: 'region', initialParam: 'region' },
    ];
    raw.dataSources.tokens.source.query.filterBindings = {
      'region-filter': { target: 'dimension', queryField: '区域' },
    };
    const resolved = resolveDocument(raw, {
      region: ['中国区'],
      'report-period': { start: '2026-01', end: '2026-06' },
    });
    expect(resolved.ok).toBe(false);
    expect(resolved.issues.some((i): boolean => i.message.includes('同时由原位引用和筛选'))).toBe(true);
  });
});
