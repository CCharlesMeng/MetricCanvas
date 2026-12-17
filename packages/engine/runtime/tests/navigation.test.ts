import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type NavigationTarget, type FilterDeclaration } from '@metriccanvas/page/internal';
import {
  navigationHref,
  type FilterValues,
  projectNavigationInputs,
  resolveNavigationTarget,
  resolvePageParams,
  type NavigationInputContract,
} from '../src';
import { filterPart, isRangeFilterValue, isRangeParamValue } from '../src/navigate';
import { navigationInputIssue, filterInputIssue } from '../src/navigation-inputs';
import { type FilterValue, initialFilterValues } from '@metriccanvas/data-execution/runtime';
import { createFilterState, filterSearch, parseFilterSearch } from '../src/filter-state';
import { requiredFixture } from './required-fixture';
import type DetailDemo from '../../../page/fixtures/compat/ioc-header-scenarios/ioc-header-detail-demo.json';
import type NavigationDemo from '../../../page/fixtures/compat/ioc-header-scenarios/ioc-header-navigation-source-demo.json';
import type DetailViews from '../../../page/fixtures/contract-valid/detail-views.json';

type LegacyNavigation = Omit<typeof NavigationDemo, 'strictURLInputs' | 'params'> & {
  strictURLInputs?: typeof NavigationDemo.strictURLInputs;
  params: typeof NavigationDemo.params | NavigationInputContract['params'];
};

describe('navigate', (): void => {
  const filters: FilterValues = new Map([
    [
      'region',
      { type: 'dimension', dimension: 'office-code', level: 'office', values: ['SH', '北京&华南'] },
    ],
    ['period', { type: 'timeRange', from: '2026-04-01', to: '2026-04-30' }],
    ['unused', { type: 'search', query: '不得泄漏' }],
  ]);
  const query: NonNullable<NavigationTarget['query']> = {
    code: { source: 'row', field: 'code' },
    month: { source: 'param', id: 'month' },
    region: { source: 'filter', id: 'region' },
    level: { source: 'filter', id: 'region', part: 'level' },
    from: { source: 'filter', id: 'period', part: 'from' },
    to: { source: 'filter', id: 'period', part: 'to' },
  };
  describe('普通 URL 导航', (): void => {
    it('三种显式来源，重复键，范围和层级，query 覆盖与 hash 保留', (): void => {
      const href = navigationHref(
        { href: '../detail?tab=sales&code=old&code=older#history', query },
        filters,
        new Map([
          ['month', '2026-04'],
          ['secret', '不携带'],
        ]),
        { code: 'A&?/%# +中文' },
      );
      const url = new URL(href, 'https://host.example/app/list');
      expect(url.pathname).toBe('/detail');
      expect(url.hash).toBe('#history');
      expect([...url.searchParams.entries()]).toEqual([
        ['tab', 'sales'],
        ['code', 'A&?/%# +中文'],
        ['month', '2026-04'],
        ['region', 'SH'],
        ['region', '北京&华南'],
        ['level', 'office'],
        ['from', '2026-04-01'],
        ['to', '2026-04-30'],
      ]);
    });
    it('缺值省略，静态同名参数保留，0 与 false 不丢失', (): void => {
      expect(
        navigationHref(
          {
            href: '/detail?code=static',
            query: {
              code: { source: 'row', field: 'missing' },
              zero: { source: 'row', field: 'zero' },
              flag: { source: 'row', field: 'flag' },
            },
          },
          new Map(),
          new Map(),
          { zero: 0, flag: false },
        ),
      ).toBe('/detail?code=static&zero=0&flag=false');
      for (const code of [null, '', NaN]) {
        expect(
          navigationHref(
            { href: '/detail', query: { code: { source: 'row', field: 'code' } } },
            new Map(),
            new Map(),
            { code },
          ),
        ).toBe('/detail');
      }
    });
    it('不解析 hash 路由内部 query', (): void => {
      expect(
        navigationHref(
          { href: '/#/detail?tab=sales', query: { code: { source: 'row', field: 'code' } } },
          new Map(),
          new Map(),
          { code: 'A001' },
        ),
      ).toBe('/?code=A001#/detail?tab=sales');
    });
    it('绝对地址与文档基址解析，禁止可执行 scheme', (): void => {
      for (const href of [
        'https://example.com/detail',
        'http://example.com',
        '/detail',
        'detail',
        '?tab=x',
        '#history',
      ]) {
        expect(navigationHref({ href }, new Map(), new Map())).toBe(href);
      }
      for (const href of [
        'javascript:alert(1)',
        'data:text/html,x',
        'file:///tmp/x',
        ' java\nscript:x',
        '\\evil',
      ]) {
        expect((): string => navigationHref({ href }, new Map(), new Map())).toThrow();
      }
    });
  });

  it('IOC F8 separates row month and page month without inventing a fallback date', (): void => {
    const params = new Map([['mtime', '202604']]);
    const project: NavigationTarget = {
      href: '/pages/ioc-project-detail',
      query: { mtime: { source: 'row', field: 'mtime' } },
    };
    const customer: NavigationTarget = {
      href: '/pages/ioc-customer-detail',
      query: { mtime: { source: 'param', id: 'mtime' } },
    };
    expect(navigationHref(project, new Map(), params, { mtime: '202603' })).toBe(
      '/pages/ioc-project-detail?mtime=202603',
    );
    expect(navigationHref(customer, new Map(), params, { mtime: '202603' })).toBe(
      '/pages/ioc-customer-detail?mtime=202604',
    );
    expect(navigationHref(project, new Map(), params, {})).toBe('/pages/ioc-project-detail');
  });
});

describe('navigation-inputs', (): void => {
  const contract: NavigationInputContract = {
    pageId: 'detail',
    params: [
      { id: 'project', type: 'string', required: true },
      { id: 'month', type: 'time', granularity: 'month', required: true },
    ],
    filters: [
      {
        id: 'regions',
        type: 'dimension',
        dimension: 'region',
        label: '区域',
        display: 'select',
        selection: { mode: 'multiple' },
        options: [
          { value: 'CN', label: '中国' },
          { value: 'FR', label: '法国' },
        ],
      },
    ],
  };
  const target = {
    href: '/detail?project=stale#title',
    validateTargetInputs: true as const,
    query: {
      project: { source: 'row' as const, field: 'code' },
      month: { source: 'param' as const, id: 'month' },
      regions: { source: 'filter' as const, id: 'regions' },
    },
  };
  it('projects declared inputs without copying result rows, credentials or caller state', (): void => {
    const raw: typeof DetailDemo = JSON.parse(
      readFileSync(
        'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-detail-demo.json',
        'utf8',
      ),
    );
    const p = projectNavigationInputs(raw);
    expect(Object.keys(p).sort()).toEqual(['filters', 'iocRegion', 'pageId', 'params']);
    expect(p.pageId).toBe(raw.id);
    requiredFixture(p.filters[0], 'first filter').label = 'copy';
    expect(raw.filters[0].label).not.toBe('copy');
  });
  it('passes encoded scalar/multiple inputs and preserves target hash with no implicit inheritance', (): void => {
    const filters: FilterValues = new Map([
      ['regions', { type: 'dimension', dimension: 'region', values: ['CN', 'FR'] }],
      ['secret', { type: 'search', query: 'not-inherited' }],
    ]);
    const result = resolveNavigationTarget(
      target,
      filters,
      new Map([['month', '2026-09']]),
      { code: 'P&中文' },
      contract,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const url = new URL(result.href, 'http://local');
    expect(url.searchParams.get('project')).toBe('P&中文');
    expect(url.searchParams.getAll('regions')).toEqual(['CN', 'FR']);
    expect(url.hash).toBe('#title');
    expect(url.searchParams.has('secret')).toBe(false);
  });
  it('rejects absent target capability and a missing row key instead of preserving stale href input', (): void => {
    expect(
      resolveNavigationTarget(target, new Map(), new Map([['month', '2026-09']]), { code: 'P' }),
    ).toMatchObject({ ok: false, code: 'NAVIGATION_INPUT_UNAVAILABLE' });
    expect(
      resolveNavigationTarget(target, new Map(), new Map([['month', '2026-09']]), {}, contract),
    ).toMatchObject({ ok: false, code: 'NAVIGATION_INPUT_INVALID' });
  });
  it('rejects incompatible quarter, duplicate scalar, unknown key, invalid enum and partial range', (): void => {
    for (const href of [
      '/detail?project=P&month=quarter:2026-Q3',
      '/detail?project=P&project=Q&month=2026-09',
      '/detail?project=P&month=2026-09&other=x',
      '/detail?project=P&month=2026-09&regions=BAD',
    ]) {
      expect(navigationInputIssue(href, contract)).toBeTruthy();
    }
    const range: NavigationInputContract = {
      pageId: 'range',
      params: [],
      filters: [{ id: 'period', label: '时间', type: 'timeRange', precision: 'month' }],
    };
    expect(navigationInputIssue('/range?period.from=2026-01', range)).toBeTruthy();
  });
  it('explicit invalid scalar never falls back to a valid default, including duplicate single values', (): void => {
    const declarations = [{ id: 'n', type: 'number' as const, required: true, default: 7 }];
    expect(resolvePageParams('n=bad', declarations, { strict: true }).missing).toEqual(['n']);
    expect(resolvePageParams('n=1&n=2', declarations, { strict: true }).missing).toEqual(['n']);
  });
  it('never truncates a complete quarter into a detail month even through explicit from mapping', (): void => {
    const destination: NavigationInputContract = {
      pageId: 'detail',
      params: [],
      filters: [
        {
          id: 'month',
          label: '单月',
          type: 'timePoint',
          granularity: 'month',
          disableFuture: false,
        },
      ],
    };
    expect(
      resolveNavigationTarget(
        {
          href: '/detail',
          validateTargetInputs: true,
          query: { month: { source: 'filter', id: 'period', part: 'from' } },
        },
        new Map([
          [
            'period',
            {
              type: 'timeRange',
              from: '2026-07',
              to: '2026-09',
              selection: { mode: 'quarter', value: '2026-Q3' },
            },
          ],
        ]),
        new Map(),
        {},
        destination,
      ),
    ).toMatchObject({ ok: false, code: 'NAVIGATION_INPUT_INVALID' });
  });
  it('a typed range parameter preserves its complete interval through URL serialization', (): void => {
    const inputContract: NavigationInputContract = {
      pageId: 'range',
      params: [
        {
          id: 'time',
          type: 'timeRange',
          required: true,
          granularity: 'month',
          path: '/params/query/times/0',
        },
      ],
      filters: [],
    };
    const result = resolveNavigationTarget(
      {
        href: '/range',
        validateTargetInputs: true,
        query: { time: { source: 'param', id: 'window' } },
      },
      new Map(),
      new Map([['window', { start: '2026-07', end: '2026-09', granularity: 'month' }]]),
      {},
      inputContract,
    );
    expect(result).toEqual({ ok: true, href: '/range?time=2026-07..2026-09' });
  });
  it('target public input projection excludes detail-private filters', (): void => {
    const raw: typeof DetailViews = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/detail-views.json', 'utf8'),
    );
    const projection = projectNavigationInputs(raw);
    const privateIds = new Set(
      raw.detailViews.flatMap((v: { filters: string[] }): string[] => v.filters),
    );
    expect(privateIds.size).toBeGreaterThan(0);
    expect(projection.filters.some((f): boolean => privateIds.has(f.id))).toBe(false);
  });
  it('an explicitly mapped missing required key never falls back to a different target entity default', (): void => {
    const defaults: NavigationInputContract = {
      pageId: 'detail',
      params: [{ id: 'project', type: 'string', required: true, default: 'OTHER-PROJECT' }],
      filters: [],
    };
    expect(
      resolveNavigationTarget(
        {
          href: '/detail?project=stale',
          validateTargetInputs: true,
          query: { project: { source: 'row', field: 'missing' } },
        },
        new Map(),
        new Map(),
        {},
        defaults,
      ),
    ).toMatchObject({ ok: false, code: 'NAVIGATION_INPUT_INVALID' });
  });
  it('hierarchical filter values cannot silently change to a different target default level', (): void => {
    const inputContract: NavigationInputContract = {
      pageId: 'tree',
      params: [],
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo_code',
          label: '区域',
          display: 'tree',
          defaultLevel: 'geo',
          hierarchy: [
            { id: 'geo', label: '大区', dimension: 'geo_code' },
            { id: 'office', label: '代表处', dimension: 'office_code' },
          ],
        },
      ],
    };
    const filters: FilterValues = new Map([
      [
        'source-region',
        { type: 'dimension', dimension: 'office_code', level: 'office', values: ['X'] },
      ],
    ]);
    const destination = {
      href: '/tree',
      validateTargetInputs: true as const,
      query: { region: { source: 'filter' as const, id: 'source-region' } },
    };
    expect(
      resolveNavigationTarget(destination, filters, new Map(), {}, inputContract),
    ).toMatchObject({
      ok: false,
      code: 'NAVIGATION_INPUT_INVALID',
    });
    expect(
      resolveNavigationTarget(
        {
          ...destination,
          query: {
            ...destination.query,
            'region.level': { source: 'filter', id: 'source-region', part: 'level' },
          },
        },
        filters,
        new Map(),
        {},
        inputContract,
      ).ok,
    ).toBe(true);
  });
  it('fixed legacy input mode exposes neither URL-overridable constants nor filters', (): void => {
    const raw: LegacyNavigation = JSON.parse(
      readFileSync(
        'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-navigation-source-demo.json',
        'utf8',
      ),
    );
    delete raw.strictURLInputs;
    raw.params = [{ id: 'source-label', type: 'string', required: true, value: '固定' }];
    const projection = projectNavigationInputs(raw);
    expect(projection.params).toEqual([]);
    expect(projection.filters).toEqual([]);
  });
});

describe('finalization-navigation', (): void => {
  const now = new Date(2026, 10, 9);
  const filter: FilterDeclaration = {
    id: 'period',
    type: 'timeRange',
    display: 'period',
    precision: 'date',
    default: { mode: 'last12Months', finalizationName: '经营数据' },
  };
  const initial = (): Map<string, FilterValue> =>
    initialFilterValues([filter], now, undefined, 0, new Map([['经营数据', '2026-08-18']]));
  describe('finalized periods keep their applied window', (): void => {
    it('roundtrips an anchored twelve-month window across clocks', (): void => {
      const values = initial();
      const state = createFilterState(values, [filter], new Map(), { now: (): Date => now });
      const observed: unknown[] = [];
      const release = state.subscribe((value): number => observed.push(value.get('period')));
      expect(observed[0]).toMatchObject({ from: '2025-09-01', to: '2026-08-31' });
      release();
      const search = filterSearch(values, [filter]);
      expect(search).toContain('period.from=2025-09-01');
      expect(parseFilterSearch(search, [filter], new Date(2027, 1, 1))).toEqual(values);
    });
    it('uses existing explicit navigation bindings to preserve mode and exact boundaries', (): void => {
      const href = navigationHref(
        {
          href: '/pages/detail',
          query: {
            period: { source: 'filter', id: 'period' },
            'period.from': { source: 'filter', id: 'period', part: 'from' },
            'period.to': { source: 'filter', id: 'period', part: 'to' },
          },
        },
        initial(),
        new Map(),
      );
      expect(
        parseFilterSearch(
          new URL(href, 'https://example.test').search,
          [filter],
          new Date(2027, 1, 1),
        ),
      ).toEqual(initial());
    });
    it.each([
      'period=last12Months&period.from=2025-09-01',
      'period=last12Months&period.from=2025-09-02&period.to=2026-08-31',
    ])('rejects incomplete or truncated inherited windows', (search): void => {
      expect(parseFilterSearch(search, [filter], now).has('period')).toBe(false);
    });
    it('includes the current month when the URL is decoded without a cutoff', (): void => {
      expect(parseFilterSearch('period=last12Months', [filter], now).get('period')).toMatchObject({
        from: '2025-12-01',
        to: '2026-11-30',
      });
    });
    it('defers cutoff-dependent validation for a mode-only input and still rejects duplicates', (): void => {
      const bounded: FilterDeclaration = { ...filter, max: '2026-08-31' };
      expect(filterInputIssue('period=last12Months', [bounded], now)).toBeUndefined();
      expect(filterInputIssue('period=last12Months&period=last12Months', [bounded], now)).toContain(
        '重复',
      );
    });
  });
});

describe('navigate guards and filterPart boundaries', (): void => {
  it('isRangeParamValue narrows only non-array objects with string start and end', (): void => {
    expect(isRangeParamValue({ start: '2026-01', end: '2026-06' })).toBe(true);
    expect(isRangeParamValue({ start: '2026-01', end: '2026-06', granularity: 'month' })).toBe(
      true,
    );
    expect(isRangeParamValue(null)).toBe(false);
    expect(isRangeParamValue(undefined)).toBe(false);
    expect(isRangeParamValue('2026-01..2026-06')).toBe(false);
    expect(isRangeParamValue(['2026-01', '2026-06'])).toBe(false);
    expect(isRangeParamValue({ start: '2026-01' })).toBe(false);
    expect(isRangeParamValue({ start: 202601, end: '2026-06' })).toBe(false);
  });

  it('isRangeFilterValue matches timeRange and numberRange exclusively', (): void => {
    expect(isRangeFilterValue({ type: 'timeRange', from: '2026-01', to: '2026-03' })).toBe(true);
    expect(isRangeFilterValue({ type: 'numberRange', from: 10, to: 100 })).toBe(true);
    expect(isRangeFilterValue({ type: 'dimension', dimension: 'region', values: ['CN'] })).toBe(
      false,
    );
    expect(isRangeFilterValue({ type: 'search', query: 'abc' })).toBe(false);
  });

  it('filterPart extracts named parts and default values across all filter variants', (): void => {
    expect(filterPart(undefined, 'value')).toBeUndefined();
    expect(filterPart({ type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' }, 'from')).toBe(
      '2026-01',
    );
    expect(filterPart({ type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' }, 'to')).toBe(
      '2026-03',
    );
    expect(filterPart({ type: 'timeRange', mode: 'month', from: '2026-01', to: '2026-03' }, 'mode')).toBe(
      'month',
    );
    expect(filterPart({ type: 'timeRange', from: '2026-01', to: '2026-03' }, 'value')).toBeUndefined();
    expect(
      filterPart(
        {
          type: 'timeRange',
          from: '2026-07',
          to: '2026-09',
          selection: { mode: 'quarter', value: '2026-Q3' },
        },
        'value',
      ),
    ).toBe('quarter:2026-Q3');
    expect(
      filterPart(
        {
          type: 'timeRange',
          from: '2025-09-01',
          to: '2026-08-31',
          selection: { mode: 'last12Months' },
        },
        'value',
      ),
    ).toBe('last12Months');
    expect(filterPart({ type: 'numberRange', from: 5, to: 20 }, 'from')).toBe(5);
    expect(filterPart({ type: 'numberRange', from: 5, to: 20 }, 'to')).toBe(20);
    expect(filterPart({ type: 'numberRange', from: 5, to: 20 }, 'value')).toBeUndefined();
    expect(filterPart({ type: 'numberRange', from: 5, to: 20 }, 'mode')).toBeUndefined();
    expect(
      filterPart({ type: 'dimension', dimension: 'office', level: 'geo', values: ['EA'] }, 'level'),
    ).toBe('geo');
    expect(
      filterPart({ type: 'dimension', dimension: 'office', level: 'geo', values: ['EA'] }, 'from'),
    ).toBeUndefined();
    expect(filterPart({ type: 'search', query: 'cloud' }, 'value')).toBe('cloud');
    expect(filterPart({ type: 'search', query: 'cloud' }, 'level')).toBeUndefined();
    expect(filterPart({ type: 'timePoint', granularity: 'month', value: '2026-04' }, 'value')).toBe(
      '2026-04',
    );
    expect(filterPart({ type: 'boolean', value: true }, 'value')).toBe(true);
  });

  it('navigationHref encodes range params only for param source and removes stale key when validateTargetInputs is enabled', (): void => {
    const href = navigationHref(
      {
        href: '/detail?window=stale&missing=stale',
        validateTargetInputs: true,
        query: {
          window: { source: 'param', id: 'window' },
          missing: { source: 'row', field: 'absent' },
        },
      },
      new Map(),
      new Map([['window', { start: '2026-01', end: '2026-06', granularity: 'month' }]]),
      {},
    );
    expect(href).toBe('/detail?window=2026-01..2026-06');
  });
});
