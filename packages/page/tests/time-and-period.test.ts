import { readFileSync } from 'node:fs';
import type { RawComponentPage, RawPageFixture } from './fixtures/raw-page';
import type { TypedError } from '../src/errors';
import type { ResolvedPeriodQuery } from '../src/query/query-primitives';
import type {
  TimeRangeFilterDeclaration,
  TimePointFilterDeclaration,
  TimeRangeValue,
  PeriodRange,
} from '../src/filters/filter-types';
import { expect, it, describe, afterEach, beforeEach, vi } from 'vitest';
import { parsePage } from '../src/validate';
import {
  resolvePeriodSelection,
  periodSelectionFromRange,
  periodRangeLabel,
} from '../src/period/period-filter';
import { resolvePeriodComparison } from '../src/period/period-comparison';
import { comparisonCapabilityPaths } from '../src/validate/period-comparison-validation';
import { type DisplayInputsSnapshot } from '../src/period/period-facts';
import { versionPolicy, capabilityFloorErrors } from '../src/version';
import { resolvePeriodQuery } from '../src/period/period-query';
import { evaluateCondition } from '../src/condition';
import { periodCapabilityPaths } from '../src/period/period-capability';
import { extractPageParams, type ParameterCandidate } from '../src/params/extract-page-params';
import { resolveRelativeTime as resolveFilterTime } from '../src/filters/filter';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import {
  validate as validateInternalPage,
  isoWeekRange,
  isoWeekLabel,
  resolveRelativeTime as __m_resolveRelativeTime_2,
  periodFact,
  timeAvailabilityIssue,
  type DisplayInputsSnapshot as __m_DisplayInputsSnapshot_2,
  resolvePageParams,
  validateTimePointValue,
} from '../src/internal';
import { validate as __m_validate_2 } from '../src';
import { resolveTimeWindow } from '../src/period/time-param';
import { requiredFixture } from './fixtures/required-fixture';

describe('period-comparison', (): void => {
  const now = new Date(2026, 9, 29);
  const inputs = (latest = '2026-10-28'): DisplayInputsSnapshot => ({
    permissions: {},
    values: {},
    permissionRevision: 'test',
    timeZone: 'Asia/Shanghai',
    periods: { sales: { status: 'ready', latest, granularity: 'date' } },
  });
  interface ComparisonSource {
    resultScope?: string;
    query: {
      body: { dsl_list: Array<{ filter: { time: Record<string, string> }; order?: unknown }> };
      filterBindings: {
        period: {
          periodPolicy?: unknown;
          window?: unknown;
          periodComparison: Record<string, unknown>;
        };
      };
    };
  }
  type ComparisonInput = RawPageFixture<Record<string, { source: ComparisonSource }>> & {
    filters: Array<Record<string, unknown>>;
  };
  const document = (): ComparisonInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/period-comparison-demo.json', import.meta.url),
        'utf8',
      ),
    );
  it('inspects untrusted capability declarations without interpreting opaque data', (): void => {
    expect(
      comparisonCapabilityPaths({
        dataSources: {
          bad: null,
          malformed: {
            source: { query: { timeModes: { cases: null }, filterBindings: { bad: null } } },
            compute: [null, { op: 'joinAggregate', values: [null] }],
          },
        },
      }),
    ).toEqual([]);
    expect(
      comparisonCapabilityPaths({
        dataSources: {
          raw: {
            source: { query: { body: { periodComparison: { kind: 'current' } } } },
            compute: [{ op: 'other', values: [{ onMissing: 'zero' }] }],
          },
        },
      }),
    ).toEqual([]);
    const binding = { target: 'time', periodComparison: { kind: 'current', fact: 'sales' } };
    const query = { timeModes: { cases: { month: { filterBindings: { period: binding } } } } };
    expect(comparisonCapabilityPaths({ dataSources: { nested: { source: { query } } } })).toEqual([
      '/dataSources/nested/source/query',
    ]);
  });
  it.each([
    [{ mode: 'month', value: '2026-10' }, 'current', '2026-10-01', '2026-10-28'],
    [{ mode: 'month', value: '2026-10' }, 'previousPeriod', '2026-09-01', '2026-09-28'],
    [{ mode: 'quarter', value: '2026-Q4' }, 'previousPeriod', '2026-07-01', '2026-07-28'],
    [{ mode: 'year', value: '2026' }, 'previousYear', '2025-01-01', '2025-10-28'],
    [{ mode: 'year', value: '2026' }, 'previousPeriod', '2025-01-01', '2025-10-28'],
    [{ mode: 'last12Months' }, 'previousPeriod', '2024-11-01', '2025-10-28'],
    [{ mode: 'last12Months' }, 'previousYear', '2024-11-01', '2025-10-28'],
    [{ mode: 'month', value: '2024-02' }, 'previousPeriod', '2024-01-01', '2024-01-31'],
    [{ mode: 'quarter', value: '2026-Q1' }, 'previousPeriod', '2025-10-01', '2025-12-31'],
  ] as const)('derives %j %s calendar boundaries', (selection, kind, from, to): void => {
    const range = resolvePeriodSelection(selection, now);
    const original = structuredClone(range);
    expect(resolvePeriodComparison(range, { kind, fact: 'sales' }, inputs())).toEqual({ from, to });
    expect(range).toEqual(original);
  });
  it('clamps leap dates and month ends, consuming the frozen rolling range', (): void => {
    const month = resolvePeriodSelection({ mode: 'month', value: '2024-02' }, now);
    expect(
      resolvePeriodComparison(month, { kind: 'previousYear', fact: 'sales' }, inputs('2024-02-29')),
    ).toEqual({ from: '2023-02-01', to: '2023-02-28' });
    const year = resolvePeriodSelection({ mode: 'year', value: '2024' }, now);
    expect(
      resolvePeriodComparison(year, { kind: 'previousYear', fact: 'sales' }, inputs('2024-02-29'))
        .to,
    ).toBe('2023-02-28');
    const rolling = resolvePeriodSelection({ mode: 'last12Months' }, now, 'month');
    expect(
      resolvePeriodComparison(
        rolling,
        { kind: 'previousYear', fact: 'sales' },
        inputs('2027-01-01'),
      ),
    ).toEqual({ from: '2024-11-01', to: '2025-10-31' });
  });
  it('fails closed on missing/stale cutoff, unavailable current period and calendar underflow', (): void => {
    const range = resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now);
    expect((): TimeRangeValue => resolvePeriodComparison(range, { kind: 'current', fact: 'sales' })).toThrow(
      '统计截止时间',
    );
    const stale = inputs();
    requiredFixture(stale.periods, 'periods').sales.filterRevision = 1;
    expect((): TimeRangeValue =>
      resolvePeriodComparison(range, { kind: 'current', fact: 'sales' }, stale, 2),
    ).toThrow('统计截止时间');
    expect((): TimeRangeValue =>
      resolvePeriodComparison(range, { kind: 'current', fact: 'sales' }, inputs('2026-09-30')),
    ).toThrow('尚无');
    const old = resolvePeriodSelection({ mode: 'year', value: '0001' }, now);
    expect((): TimeRangeValue =>
      resolvePeriodComparison(old, { kind: 'previousYear', fact: 'sales' }, inputs()),
    ).toThrow('公历');
  });
  it('accepts the complete demo and gates all new declarations at 6.77', (): void => {
    const raw = document();
    expect(parsePage(raw)).toMatchObject({ ok: true });
    raw.schemaVersion = '6.76';
    expect(parsePage(raw).ok).toBe(false);
  });
  it.each([
    'periodPolicy',
    'window',
    'ordinary',
    'granularity',
    'fixed',
    'limited',
    'incomplete',
    'unknown-kind',
    'unknown-field',
  ])('rejects invalid comparison declaration %s', (kind): void => {
    const raw = document();
    const source = raw.dataSources.current.source;
    const binding = source.query.filterBindings.period;
    const item = source.query.body.dsl_list[0];
    if (kind === 'periodPolicy') {
      binding.periodPolicy = { kind: 'fixed', period: 'day' };
    }
    if (kind === 'window') {
      binding.window = { kind: 'period', unit: 'month' };
    }
    if (kind === 'ordinary') {
      delete raw.filters[0].display;
    }
    if (kind === 'granularity') {
      item.filter.time.period = 'month';
    }
    if (kind === 'fixed') {
      item.filter.time.start = '2026-01-01';
    }
    if (kind === 'limited') {
      item.order = { limit: 5 };
    }
    if (kind === 'incomplete') {
      delete source.resultScope;
    }
    if (kind === 'unknown-kind') {
      binding.periodComparison.kind = 'lastMonth';
    }
    if (kind === 'unknown-field') {
      binding.periodComparison.cutoff = '2026-10-28';
    }
    expect(parsePage(raw).ok).toBe(false);
  });

  it('rejects tampered applied ranges instead of shifting a different calendar period', (): void => {
    const range = resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now);
    expect((): TimeRangeValue =>
      resolvePeriodComparison(
        { ...range, from: '2026-09-01' },
        { kind: 'previousYear', fact: 'sales' },
        inputs(),
      ),
    ).toThrow('不一致');
    const rolling = resolvePeriodSelection({ mode: 'last12Months' }, now);
    expect((): TimeRangeValue =>
      resolvePeriodComparison(
        { ...rolling, to: '2026-09-29' },
        { kind: 'previousYear', fact: 'sales' },
        inputs(),
      ),
    ).toThrow('完整自然月');
  });

  it.each([
    [{ mode: 'month', value: '2026-10' }, 'current', '2026-10-01', '2026-10-31'],
    [{ mode: 'month', value: '2026-10' }, 'previousYear', '2025-10-01', '2025-10-31'],
    [{ mode: 'month', value: '2024-02' }, 'previousYear', '2023-02-01', '2023-02-28'],
    [{ mode: 'quarter', value: '2026-Q4' }, 'previousYear', '2025-10-01', '2025-12-31'],
    [{ mode: 'quarter', value: '2026-Q4' }, 'previousPeriod', '2026-07-01', '2026-09-30'],
    [{ mode: 'year', value: '2026' }, 'previousYear', '2025-01-01', '2025-12-31'],
    [{ mode: 'last12Months' }, 'previousYear', '2024-11-01', '2025-10-31'],
  ] as const)(
    'compares the full applied selection without host facts: %j %s',
    (selection, kind, from, to): void => {
      const range = resolvePeriodSelection(selection, now);
      expect(resolvePeriodComparison(range, { kind })).toEqual({ from, to });
      expect(resolvePeriodComparison(range, { kind }, inputs('2026-01-01'))).toEqual({ from, to });
    },
  );
  it('gates fact-free month comparison at 6.92 and rejects invalid supplied fact ids', (): void => {
    const raw = document();
    raw.schemaVersion = '6.92';
    for (const id of ['current', 'previous', 'year-ago']) {
      delete raw.dataSources[id].source.query.filterBindings.period.periodComparison.fact;
      raw.dataSources[id].source.query.body.dsl_list[0].filter.time.period = 'month';
    }
    expect(parsePage(raw).ok).toBe(true);
    raw.schemaVersion = '6.91';
    expect(parsePage(raw).ok).toBe(false);
    raw.schemaVersion = '6.92';
    raw.dataSources.current.source.query.filterBindings.period.periodComparison.fact = '';
    expect(parsePage(raw).ok).toBe(false);
  });
});

const FIXED_PERIOD_CASES = [
  {
    mode: 'year',
    value: '2026',
    period: 'month',
    from: '2026-01',
    to: '2026-12',
    expanded: false,
  },
  {
    mode: 'quarter',
    value: '2026-Q2',
    period: 'month',
    from: '2026-04',
    to: '2026-06',
    expanded: false,
  },
  {
    mode: 'quarter',
    value: '2026-Q3',
    period: 'quarter',
    from: '2026-Q3',
    to: '2026-Q3',
    expanded: false,
  },
  {
    mode: 'month',
    value: '2026-10',
    period: 'quarter',
    from: '2026-Q4',
    to: '2026-Q4',
    expanded: true,
  },
  {
    mode: 'year',
    value: '2026',
    period: 'quarter',
    from: '2026-Q1',
    to: '2026-Q4',
    expanded: false,
  },
  {
    mode: 'month',
    value: '2024-02',
    period: 'day',
    from: '2024-02-01',
    to: '2024-02-29',
    expanded: false,
  },
  {
    mode: 'month',
    value: '2026-10',
    period: 'year',
    from: '2026',
    to: '2026',
    expanded: true,
  },
  {
    mode: 'last12Months',
    value: undefined,
    period: 'year',
    from: '2025',
    to: '2026',
    expanded: true,
  },
] as const;

describe('period-query', (): void => {
  const now = new Date(2026, 9, 15);
  interface PolicyQuery {
    body: { dsl_list: Array<{ filter: { time: Record<string, unknown> }; query_type?: string }> };
    filterBindings: Record<string, Record<string, unknown>>;
  }
  type PeriodPolicyPage = RawPageFixture<
    { sales: { source: { query: PolicyQuery } } },
    { visibleWhen?: unknown }
  > & {
    filters: TimeRangeFilterDeclaration[];
  };
  const document = (): PeriodPolicyPage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/dashboard-period-filter.json', import.meta.url),
        'utf8',
      ),
    );
  function policyDocument(): PeriodPolicyPage {
    const page = document();
    page.schemaVersion = versionPolicy.current;
    const query = page.dataSources.sales.source.query;
    query.filterBindings['period-filter'] = {
      target: 'time',
      periodPolicy: { kind: 'fixed', period: 'month' },
    };
    delete query.body.dsl_list[0].filter.time.period;
    return page;
  }
  it.each(FIXED_PERIOD_CASES)(
    'resolves $mode into fixed $period without changing the selection',
    ({ mode, value, period, from, to, expanded }): void => {
      const range = resolvePeriodSelection(
        mode === 'last12Months' ? { mode } : { mode, value },
        now,
        'month',
      );
      const before = structuredClone(range);
      expect(resolvePeriodQuery(range, { kind: 'fixed', period })).toEqual({
        period,
        from,
        to,
        expanded,
      });
      expect(range).toEqual(before);
    },
  );
  it('uses applied last twelve months and rejects unsupported selection without fallback', (): void => {
    const range = resolvePeriodSelection({ mode: 'last12Months' }, now);
    expect(
      resolvePeriodQuery(range, { kind: 'selection', supportedPeriods: ['month'] }),
    ).toMatchObject({ period: 'month', from: '2025-11', to: '2026-10' });
    expect((): ResolvedPeriodQuery =>
      resolvePeriodQuery(range, { kind: 'selection', supportedPeriods: ['year'] }),
    ).toThrow('不支持');
    expect((): ResolvedPeriodQuery =>
      resolvePeriodQuery(resolvePeriodSelection({ mode: 'quarter', value: '2026-Q1' }, now), {
        kind: 'selection',
        supportedPeriods: ['month', 'year'],
      }),
    ).toThrow('不支持');
  });
  it('keeps legacy documents readable and new policy versioned', (): void => {
    expect(parsePage(document()).ok).toBe(true);
    expect(parsePage(policyDocument()).ok).toBe(true);
    const page = policyDocument();
    page.schemaVersion = '6.66';
    expect(parsePage(page).ok).toBe(false);
  });
  it.each([
    'period',
    'start',
    'end',
    'param',
    'window',
    'bodyWindow',
    'object',
    'ordinary',
    'duplicate',
    'unknown',
  ])('rejects ambiguous or invalid policy %s', (kind): void => {
    const page = policyDocument();
    const q = page.dataSources.sales.source.query;
    const time = q.body.dsl_list[0].filter.time;
    const b = q.filterBindings['period-filter'];
    if (['period', 'start', 'end', 'param'].includes(kind)) {
      time[kind] = 'bad';
    }
    if (kind === 'window') {
      b.window = { kind: 'period', unit: 'month' };
    }
    if (kind === 'bodyWindow') {
      time.window = { kind: 'period', unit: 'month' };
    }
    if (kind === 'object') {
      q.body.dsl_list[0].query_type = 'object';
    }
    if (kind === 'ordinary') {
      delete page.filters[0].display;
    }
    if (kind === 'duplicate') {
      b.periodPolicy = { kind: 'selection', supportedPeriods: ['month', 'month'] };
    }
    if (kind === 'unknown') {
      b.periodPolicy = { kind: 'fixed', period: 'week' };
    }
    expect(parsePage(page).ok).toBe(false);
  });
  it('reads applied selection mode, preserves not/pending and rejects non-period references', (): void => {
    const declaration = policyDocument().filters[0];
    const condition = { filter: 'period-filter', part: 'mode', op: 'eq', value: 'month' } as const;
    const range = resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now);
    const context = {
      declarations: [declaration],
      filters: new Map([['period-filter', { type: 'timeRange', ...range }]]),
    };
    expect(evaluateCondition(condition, context).status).toBe('allow');
    expect(evaluateCondition({ not: condition }, { ...context, filters: new Map() }).status).toBe(
      'pending',
    );
    expect(
      evaluateCondition(condition, {
        ...context,
        declarations: [{ ...declaration, display: undefined }],
      }).status,
    ).toBe('error');
  });
  it('validates period conditions on columns, components and sections with a version floor', (): void => {
    const page = policyDocument();
    const condition = { filter: 'period-filter', part: 'mode', op: 'eq', value: 'year' };
    page.sections[0].visibleWhen = condition;
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.66';
    expect(parsePage(page).ok).toBe(false);
    page.schemaVersion = versionPolicy.current;
    condition.value = 'yeer';
    expect(parsePage(page).ok).toBe(false);
  });
  it('does not discover capabilities inside raw query bodies or inline rows', (): void => {
    const fake = { filter: 'period-filter', part: 'mode', op: 'eq', value: 'year' };
    expect(
      periodCapabilityPaths({
        dataSources: {
          a: { source: { type: 'query', query: { body: { fake } } } },
          b: { source: { type: 'inline', rows: [fake] } },
        },
      }),
    ).toEqual([]);
  });

  it('encodes the selected quarter directly', (): void => {
    const range = resolvePeriodSelection({ mode: 'quarter', value: '2026-Q3' }, now);
    expect(resolvePeriodQuery(range, { kind: 'selection', supportedPeriods: ['quarter'] })).toEqual(
      { period: 'quarter', from: '2026-Q3', to: '2026-Q3', expanded: false },
    );
    const page = policyDocument();
    page.dataSources.sales.source.query.filterBindings['period-filter'].periodPolicy = {
      kind: 'selection',
      supportedPeriods: ['quarter'],
    };
    expect(parsePage(page).ok).toBe(true);
  });

  it.each([
    { kind: 'fixed', period: 'quarter' },
    { kind: 'selection', supportedPeriods: ['quarter'] },
  ])('requires 6.86 for quarter policy %j', (policy): void => {
    const page = policyDocument();
    page.dataSources.sales.source.query.filterBindings['period-filter'].periodPolicy = policy;
    page.schemaVersion = '6.85';
    expect(parsePage(page).ok).toBe(false);
    page.schemaVersion = versionPolicy.current;
    expect(parsePage(page).ok).toBe(true);
  });

  it('keeps period-query-defaults-legacy compat fixture readable at schema level', (): void => {
    const legacy: unknown = JSON.parse(
      readFileSync(
        new URL('../fixtures/compat/period-query-defaults-legacy.json', import.meta.url),
        'utf8',
      ),
    );
    expect(parsePage(legacy).ok).toBe(true);
  });
});

function usesPeriodFilter(candidate: ParameterCandidate): boolean {
  return candidate.locations.some((location): boolean => location.filterId === 'period-filter');
}

describe('finalization-default', (): void => {
  type FinalizationInput = RawPageFixture & {
    filters: Array<Record<string, unknown> & { default: Record<string, unknown> }>;
  };
  function page(): FinalizationInput {
    const value: FinalizationInput = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/dashboard-period-filter.json', import.meta.url),
        'utf8',
      ),
    );
    value.schemaVersion = '6.104';
    value.filters[0].default = { mode: 'month', finalizationName: '经营数据' };
    return value;
  }
  describe('finalization default contract', (): void => {
    it.each(['month', 'quarter', 'year', 'last12Months'])('accepts natural %s defaults', (mode): void => {
      const value = page();
      value.filters[0].default.mode = mode;
      expect(parsePage(value).ok).toBe(true);
    });
    it.each(['date', 'month'])('accepts %s point defaults', (granularity): void => {
      const value = page();
      value.filters = [
        { id: 'point', type: 'timePoint', granularity, default: { finalizationName: '经营数据' } },
      ];
      value.sections = [
        {
          id: 'body',
          components: [
            { id: 'text', type: 'text', layout: { span: 12 }, props: { body: '合成测试' } },
          ],
        },
      ];
      value.dataSources = {};
      delete value.iocHeader;
      expect(parsePage(value).ok).toBe(true);
    });
    it.each(['', '   ', 42, null])('rejects invalid name %j', (name): void => {
      const value = page();
      value.filters[0].default.finalizationName = name;
      expect(parsePage(value).ok).toBe(false);
    });
    it.each(['timePoint', 'timeRange'])('rejects whitespace-only names for %s defaults', (type): void => {
      const value = page();
      value.filters = [
        {
          id: 'date',
          type,
          default: { finalizationName: '   ' },
          ...(type === 'timePoint' ? { granularity: 'date' } : { precision: 'month' }),
        },
      ];
      value.dataSources = {};
      delete value.iocHeader;
      value.sections = [
        {
          id: 'body',
          components: [
            { id: 'note', type: 'text', layout: { span: 12 }, props: { body: '校验空白定稿名称' } },
          ],
        },
      ];
      expect(parsePage(value).ok).toBe(false);
    });
    it.each(['value', 'from', 'anchor'])('rejects a competing explicit %s', (key): void => {
      const value = page();
      value.filters[0].default[key] = '2026-10';
      expect(parsePage(value).ok).toBe(false);
    });
    it('rejects the new capability on an old version', (): void => {
      const value = page();
      value.schemaVersion = '6.98';
      const parsed = parsePage(value);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ path: '/filters/0/default/finalizationName' }),
          ]),
        );
      }
    });
    it.each(['5.0', '5.4', '6.98', '6.100'])(
      'requires the capability floor even through %s compatibility reading',
      (schemaVersion): void => {
        expect(
          capabilityFloorErrors({
            schemaVersion,
            filters: [
              {
                id: 'point',
                type: 'timePoint',
                granularity: 'date',
                default: { finalizationName: '经营数据' },
              },
            ],
          }),
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ path: '/filters/0/default/finalizationName' }),
          ]),
        );
      },
    );
    it.each(['month', 'quarter', 'year', 'last12Months'])(
      'accepts a non-empty name array for a %s default',
      (mode): void => {
        const value = page();
        value.schemaVersion = '6.140';
        value.filters[0].default = { mode, finalizationName: ['合同数据', ' 经营数据 '] };
        expect(parsePage(value).ok).toBe(true);
      },
    );
    it.each([[], [''], ['经营数据', 9], ['经营数据', '  ']].map((value): [Array<string | number>] => [value]))(
      'rejects an invalid name array %j',
      (finalizationName): void => {
        const value = page();
        value.schemaVersion = '6.140';
        value.filters[0].default = { mode: 'month', finalizationName };
        expect(parsePage(value).ok).toBe(false);
      },
    );
    it('requires 6.140 for a name array at the existing field path', (): void => {
      const value = page();
      value.schemaVersion = '6.139';
      value.filters[0].default.finalizationName = ['经营数据'];
      const parsed = parsePage(value);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ path: '/filters/0/default/finalizationName' }),
          ]),
        );
      }
    });
    it.each([
      {
        layout: 'report',
        filter: { type: 'timeRange', display: 'period', default: { mode: 'month' } },
      },
      { layout: 'dashboard', filter: { type: 'timeRange', precision: 'month', default: {} } },
      { layout: 'dashboard', filter: { type: 'timePoint', granularity: 'month', default: {} } },
    ])('rejects an array outside Dashboard natural periods %j', ({ layout, filter }): void => {
      const value = page();
      value.schemaVersion = '6.140';
      value.layout = layout;
      value.filters[0] = {
        id: 'period-filter',
        ...filter,
        default: { ...filter.default, finalizationName: ['经营数据'] },
      };
      value.dataSources = {};
      delete value.iocHeader;
      value.sections = [
        {
          id: 'body',
          components: [
            { id: 'note', type: 'text', layout: { span: 12 }, props: { body: '定稿名称' } },
          ],
        },
      ];
      expect(parsePage(value).ok).toBe(false);
    });
    it('keeps relative defaults out of parameter extraction', (): void => {
      const result = extractPageParams(page(), { baseline: 'finalization' });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.candidates.some(usesPeriodFilter)).toBe(false);
      }
    });
  });
});

describe('relative-time', (): void => {
  // 2026-07-20 09:05 本地
  const now = new Date(2026, 6, 20, 9, 5);

  describe('结构化相对时间求值', (): void => {
    it('lastN 月含当前未完成周期：近 6 个月含 7 月', (): void => {
      expect(
        resolveFilterTime(
          { unit: 'month', range: { kind: 'lastN', n: 6 }, includeCurrent: true },
          now,
        ),
      ).toEqual({ from: '2026-02-01', to: '2026-07-20' });
    });

    it('lastN 月不含当前周期：近 6 个完整月止于 6 月', (): void => {
      expect(
        resolveFilterTime(
          { unit: 'month', range: { kind: 'lastN', n: 6 }, includeCurrent: false },
          now,
        ),
      ).toEqual({ from: '2026-01-01', to: '2026-06-30' });
    });

    it('上一个完整季度是 4–6 月', (): void => {
      expect(
        resolveFilterTime(
          { unit: 'quarter', range: { kind: 'previousComplete' }, includeCurrent: false },
          now,
        ),
      ).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    });

    it('本周至今从周一起算', (): void => {
      expect(
        resolveFilterTime(
          { unit: 'week', range: { kind: 'currentToDate' }, includeCurrent: true },
          now,
        ),
      ).toEqual({ from: '2026-07-20', to: '2026-07-20' });
    });

    it('固定锚点可复现历史区间', (): void => {
      expect(
        resolveFilterTime(
          {
            unit: 'month',
            range: { kind: 'previousComplete' },
            includeCurrent: false,
            anchor: '2026-03-15',
          },
          now,
        ),
      ).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    });

    it('datetime 精度在含当天时终点取求值时刻', (): void => {
      expect(
        resolveFilterTime(
          { unit: 'day', range: { kind: 'lastN', n: 1 }, includeCurrent: true },
          now,
          'datetime',
        ),
      ).toEqual({ from: '2026-07-20T00:00', to: '2026-07-20T09:05' });
    });
  });
});

describe('period-filter', (): void => {
  const now = new Date(2026, 9, 15);
  type PeriodFilterInput = RawPageFixture & { filters: Array<Record<string, unknown>> };
  const document = (): PeriodFilterInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/dashboard-period-filter.json', import.meta.url),
        'utf8',
      ),
    );
  describe('period contract and calendar semantics', (): void => {
    it.each([
      [{ mode: 'year', value: '2024' }, '2024-01-01', '2024-12-31'],
      [{ mode: 'quarter', value: '2026-Q1' }, '2026-01-01', '2026-03-31'],
      [{ mode: 'quarter', value: '2026-Q4' }, '2026-10-01', '2026-12-31'],
      [{ mode: 'month', value: '2024-02' }, '2024-02-01', '2024-02-29'],
      [{ mode: 'last12Months' }, '2025-11-01', '2026-10-31'],
    ] as const)('resolves %j independently from display strings', (selection, from, to): void => {
      expect(resolvePeriodSelection(selection, now)).toMatchObject({ from, to });
      expect(resolvePeriodSelection(selection, now, 'month')).toMatchObject({
        from: from.slice(0, 7),
        to: to.slice(0, 7),
      });
    });
    it('includes the current month when no cutoff is supplied', (): void => {
      expect(resolvePeriodSelection({ mode: 'month' }, now).selection).toEqual({
        mode: 'month',
        value: '2026-10',
      });
      const range = resolvePeriodSelection({ mode: 'last12Months' }, now);
      expect(periodRangeLabel(range)).toBe('25年11月~26年10月');
      expect(resolvePeriodSelection({ mode: 'last12Months' }, new Date(2026, 0, 1))).toMatchObject({
        from: '2025-02-01',
        to: '2026-01-31',
      });
    });
    it.each(['2026-Q0', '2026-Q5', '2026-Q2 extra', '0000-Q1'])(
      'rejects malformed quarter %s',
      (value): void => expect((): PeriodRange => resolvePeriodSelection({ mode: 'quarter', value }, now)).toThrow(),
    );
    it('requires parameter boundaries to match a complete declared natural period', (): void => {
      expect(
        periodSelectionFromRange({ from: '2024-02-01', to: '2024-02-29' }, 'month', 'date'),
      ).toEqual({ mode: 'month', value: '2024-02' });
      expect(
        periodSelectionFromRange({ from: '2026-04-01', to: '2026-06-29' }, 'quarter', 'date'),
      ).toBeUndefined();
    });
    it('accepts both full scenario pages and guards the capability version', (): void => {
      expect(parsePage(document()).ok).toBe(true);
      const page = document();
      page.schemaVersion = '6.26';
      expect(parsePage(page).ok).toBe(false);
    });
    it.each(['datetime', 'invalidQuarter', 'missingDefault', 'report', 'plainRange'])(
      'rejects incompatible declarations %s',
      (kind): void => {
        const page = document();
        const f = page.filters[0];
        if (kind === 'datetime') {
          f.precision = 'datetime';
        }
        if (kind === 'invalidQuarter') {
          f.default = { mode: 'quarter', value: '2026-Q5' };
        }
        if (kind === 'missingDefault') {
          delete f.default;
        }
        if (kind === 'report') {
          page.layout = 'report';
        }
        if (kind === 'plainRange') {
          delete f.display;
        }
        expect(parsePage(page).ok).toBe(false);
      },
    );
    it('does not freeze a dynamic period into a parameter candidate', (): void => {
      const result = extractPageParams(document(), { baseline: 'period-fixture' });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.candidates.some(usesPeriodFilter)).toBe(false);
      }
    });
  });

  it('limits period defaults and parameter initialization to the declared modes', (): void => {
    const page = document();
    page.schemaVersion = '6.41';
    page.filters[0].periodModes = ['year'];
    page.filters[0].default = { mode: 'year' };
    expect(parsePage(page).ok).toBe(true);
    page.filters[0].periodModes = ['year', 'month'];
    expect(parsePage(page).ok).toBe(true);
    page.filters[0].periodModes = ['year'];
    page.filters[0].default = { mode: 'month' };
    expect(parsePage(page).ok).toBe(false);
    const parameter: RawPageFixture & {
      filters: Array<{ periodModes?: string[]; initialMode: string }>;
    } = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/period-filter-parameter-page.json', import.meta.url),
        'utf8',
      ),
    );
    parameter.schemaVersion = '6.41';
    parameter.filters[0].periodModes = [parameter.filters[0].initialMode];
    expect(parsePage(parameter).ok).toBe(true);
    parameter.filters[0].periodModes = ['year'];
    parameter.filters[0].initialMode = 'quarter';
    const invalid = parsePage(parameter);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: '/filters/0/initialMode' })]),
      );
    }
  });
});

describe('period-aggregation', (): void => {
  type AggregationPage = RawComponentPage<
    { series: Array<{ aggregate?: string }> },
    {
      'rep-office-efficiency': {
        source: {
          resultScope?: string;
          initial?: unknown;
          query: {
            periodAggregation: {
              filterId: string;
              cases: { last12Months: { aggregations: Array<Record<string, unknown>> } };
            };
            body: { dsl_list: Array<{ order: { limit: number } }> };
          };
        };
      };
    }
  >;
  function example(): AggregationPage {
    return JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/sdt-period-aggregation.json', 'utf8'),
    );
  }
  it('accepts the declared field/aggregate shape and preserves the source document', (): void => {
    const document = example();
    const before = structuredClone(document);
    const result = parsePage(document);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(document).toEqual(before);
    expect(document.dataSources['rep-office-efficiency'].source.query.periodAggregation).toEqual({
      filterId: 'period',
      cases: {
        last12Months: {
          groupBy: ['rep-office'],
          aggregations: [
            { field: 'decision-count', aggregate: 'sum' },
            { field: 'avg-decision-time', aggregate: 'avg' },
          ],
        },
      },
    });
  });
  it.each([
    ['unknown field', 'field', 'absent', /数值度量/],
    ['invalid operator', 'aggregate', 'max', /允许范围/],
  ])('rejects %s with the declaration path', (_name, key, value, message): void => {
    const document = example();
    document.dataSources[
      'rep-office-efficiency'
    ].source.query.periodAggregation.cases.last12Months.aggregations[0][key] = value;
    const result = parsePage(document);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some(
        (error): boolean => error.path.includes('/periodAggregation') && message.test(error.message),
      ),
    ).toBe(true);
  });
  it('rejects duplicate, omitted and dimension aggregation fields', (): void => {
    const document = example();
    const config =
      document.dataSources['rep-office-efficiency'].source.query.periodAggregation.cases
        .last12Months;
    config.aggregations[1].field = 'decision-count';
    expect(parsePage(document).errors.map((error): string => error.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('重复'),
        expect.stringContaining('avg-decision-time'),
      ]),
    );
    config.aggregations[1].field = 'rep-office';
    expect(parsePage(document).errors.some((error): boolean => error.message.includes('数值度量'))).toBe(
      true,
    );
  });
  it('requires the period control, complete monthly source and no unproved initial/window', (): void => {
    const document = example();
    const source = document.dataSources['rep-office-efficiency'].source;
    source.query.periodAggregation.filterId = 'missing';
    delete source.resultScope;
    source.initial = { capturedAt: '2026-10-01T00:00:00Z', rows: [] };
    source.query.body.dsl_list[0].order.limit = 10;
    const messages = parsePage(document)
      .errors.map((error): string => error.message)
      .join('\n');
    expect(messages).toMatch(/时间筛选/);
    expect(messages).toMatch(/complete/);
    expect(messages).toMatch(/initial/);
    expect(messages).toMatch(/窗口/);
  });
  it('gates the new capability at 6.97 while old pages without it remain readable', (): void => {
    const document = example();
    document.schemaVersion = '6.96';
    delete requiredFixture(document.sections[0].components.at(-1), 'chart').props.series[1]
      .aggregate;
    expect(
      parsePage(document).errors.some((error): boolean => error.message.includes('6.97')),
    ).toBe(true);
    delete (
      document.dataSources['rep-office-efficiency'].source.query as { periodAggregation?: unknown }
    ).periodAggregation;
    expect(parsePage(document).ok).toBe(true);
  });
});

describe('time-extensions', (): void => {
  const resolveRelativeTime = __m_resolveRelativeTime_2;
  type DisplayInputsSnapshot = __m_DisplayInputsSnapshot_2;

  interface TimeModeCase {
    body: { dsl_list: Array<{ filter: { time: { period: string } }; output_metrics: unknown[] }> };
    filterBindings: Record<string, unknown>;
  }
  type TimeModePage = RawPageFixture<
    Record<
      string,
      {
        source: {
          query: {
            timeModes: { filterId: string; cases: Record<string, TimeModeCase> };
            body?: unknown;
          };
        };
      }
    >,
    { components: Array<{ data: { main: string } }> }
  > & {
    iocHeader: { filterIds: string[]; identity: { facts?: unknown } };
    filters: Array<TimeRangeFilterDeclaration | TimePointFilterDeclaration>;
  };
  const load = (name = 'time-modes'): TimeModePage =>
    JSON.parse(
      readFileSync(
        requiredFixture(
          pageFilesById('packages/page/fixtures/compat/ioc-header-scenarios').get(
            `ioc-header-${name}-demo`,
          ),
          'ioc-header',
        ),
        'utf8',
      ),
    );
  const now = new Date(2026, 9, 19, 12);
  const facts: DisplayInputsSnapshot = {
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
        missingRanges: [{ from: '2026-07', to: '2026-07' }],
      },
    },
  };
  describe('B4 static time contracts', (): void => {
    it.each(['time-modes', 'time-presets', 'availability', 'calendar-window'])(
      'validates actual %s page',
      (name): void => expect(validateInternalPage(load(name))).toEqual([]),
    );
    it.each([
      'missing',
      'ordinary',
      'wrong-period',
      'wrong-output',
      'wrong-binding',
      'unknown-mode',
    ])('rejects %s mode program', (kind): void => {
      const page = load();
      const query = page.dataSources.bound.source.query;
      if (kind === 'missing') {
        delete query.timeModes.cases.month;
      }
      if (kind === 'ordinary') {
        query.body = query.timeModes.cases.day.body;
      }
      if (kind === 'wrong-period') {
        query.timeModes.cases.isoWeek.body.dsl_list[0].filter.time.period = 'month';
      }
      if (kind === 'wrong-output') {
        query.timeModes.cases.isoWeek.body.dsl_list[0].output_metrics = ['different'];
      }
      if (kind === 'wrong-binding') {
        query.timeModes.cases.isoWeek.filterBindings.period = {
          target: 'timePoint',
          queryField: 'bad',
        };
      }
      if (kind === 'unknown-mode') {
        query.timeModes.cases.fiscal = query.timeModes.cases.day;
      }
      expect(validateInternalPage(page).length).toBeGreaterThan(0);
    });
    it('validates ISO year across calendar years and leap days without private week codes', (): void => {
      expect(isoWeekRange('2021-01-01')).toEqual({ from: '2020-12-28', to: '2021-01-03' });
      expect(isoWeekLabel('2021-01-01')).toBe('2020-W53');
      expect(isoWeekLabel('2027-01-04')).toBe('2027-W01');
      expect(isoWeekRange('2024-02-29')).toEqual({ from: '2024-02-26', to: '2024-03-03' });
      expect((): TimeRangeValue => isoWeekRange('2026-W01')).toThrow();
    });
    it('uses inclusive day and calendar month presets with the explicit anchor', (): void => {
      expect(
        resolveRelativeTime(
          {
            unit: 'day',
            range: { kind: 'lastN', n: 3 },
            includeCurrent: true,
            anchor: '2024-03-01',
          },
          now,
          'date',
        ),
      ).toEqual({ from: '2024-02-28', to: '2024-03-01' });
      expect(
        resolveRelativeTime(
          { unit: 'month', range: { kind: 'lastN', n: 12 }, includeCurrent: false },
          now,
          'month',
        ),
      ).toEqual({ from: '2025-10', to: '2026-09' });
    });
    it('separates latest, complete, missing data policy and strict fact validation', (): void => {
      const filter = load('availability').filters[0];
      expect(
        timeAvailabilityIssue(filter, { type: 'timePoint', value: '2026-10' }, facts),
      ).toBeUndefined();
      expect(
        timeAvailabilityIssue(filter, { type: 'timePoint', value: '2026-11' }, facts),
      ).toContain('上限');
      expect(
        timeAvailabilityIssue(filter, { type: 'timePoint', value: '2026-07' }, facts),
      ).toContain('缺数');
      delete requiredFixture(filter.availability, 'availability').blockMissing;
      expect(
        timeAvailabilityIssue(filter, { type: 'timePoint', value: '2026-07' }, facts),
      ).toBeUndefined();
      const corrupt = structuredClone(facts);
      corrupt.periods = { sales: { status: 'ready', granularity: 'date', latest: '2026-02-30' } };
      expect(periodFact(corrupt, 'sales').status).toBe('error');
      corrupt.periods = {
        sales: {
          status: 'ready',
          granularity: 'date',
          latest: '2026-02-28',
          refreshedAt: '2026-02-31T00:00:00Z',
        },
      };
      expect(periodFact(corrupt, 'sales').status).toBe('error');
      corrupt.periods = {
        sales: { status: 'ready', granularity: 'month', latest: '2026-10', filterRevision: 4 },
      };
      expect(periodFact(corrupt, 'sales', 3).status).toBe('loading');
    });
    it('never truncates a full natural year at an availability maximum', (): void => {
      const filter = {
        id: 'p',
        type: 'timeRange' as const,
        display: 'period' as const,
        availability: { fact: 'sales', max: 'latest' as const },
      };
      expect(
        timeAvailabilityIssue(
          filter,
          { type: 'timeRange', from: '2026-01-01', to: '2026-12-31' },
          facts,
        ),
      ).toContain('上限');
    });
    it('gates new declarations at 6.39 and ignores opaque data with fact-like keys', (): void => {
      const page = load();
      page.schemaVersion = '6.38';
      expect(validateInternalPage(page).some((e): boolean => e.message.includes('6.39'))).toBe(
        true,
      );
      const old: RawPageFixture & { iocHeader: { identity: { description?: unknown } } } =
        JSON.parse(
          readFileSync(
            'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-overview-demo.json',
            'utf8',
          ),
        );
      old.iocHeader.identity.description = { text: 'fact is just text' };
      expect(validateInternalPage(old)).toEqual([]);
    });
  });
  it('reports an excessive mode product as TypedError instead of throwing', (): void => {
    const page = load();
    const source = page.dataSources.bound;
    const filter = page.filters[0];
    page.filters = [];
    page.dataSources = { unbound: page.dataSources.unbound };
    page.iocHeader.filterIds = [];
    for (let i = 0; i < 8; i++) {
      const id = `period-${i}`;
      const copy = structuredClone(source);
      copy.source.query.timeModes.filterId = id;
      for (const leaf of Object.values(copy.source.query.timeModes.cases) as Array<{
        filterBindings: Record<string, unknown>;
      }>) {
        leaf.filterBindings[id] = leaf.filterBindings.period;
        delete leaf.filterBindings.period;
      }
      page.filters.push({ ...structuredClone(filter), id });
      page.iocHeader.filterIds.push(id);
      page.dataSources[`time-${i}`] = copy;
    }
    page.sections[0].components[0].data.main = 'time-0';
    delete page.iocHeader.identity.facts;
    expect((): TypedError[] => validateInternalPage(page)).not.toThrow();
    expect(validateInternalPage(page)).toContainEqual(
      expect.objectContaining({ path: '/dataSources', message: '查询模式组合超过4096' }),
    );
  });
  it('requires an explicit integration timezone rather than the browser default', (): void => {
    const invalid: DisplayInputsSnapshot = JSON.parse(JSON.stringify(facts));
    delete (invalid as Partial<DisplayInputsSnapshot>).timeZone;
    expect(periodFact(invalid, 'sales').status).toBe('error');
    invalid.timeZone = '';
    expect(periodFact(invalid, 'sales').status).toBe('error');
  });
  it('shares the validation budget with static field selection cases', (): void => {
    const page: RawPageFixture & { filters: unknown[] } = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/time-binding-branches-page.json', 'utf8'),
    );
    const extra = load();
    for (let i = 0; i < 7; i++) {
      const id = `extra-${i}`;
      const source = structuredClone(extra.dataSources.bound);
      source.source.query.timeModes.filterId = id;
      for (const leaf of Object.values(source.source.query.timeModes.cases) as Array<{
        filterBindings: Record<string, unknown>;
      }>) {
        leaf.filterBindings[id] = leaf.filterBindings.period;
        delete leaf.filterBindings.period;
      }
      page.filters.push({ ...structuredClone(extra.filters[0]), id });
      page.dataSources[id] = source;
    }
    expect(validateInternalPage(page)).toContainEqual(
      expect.objectContaining({ path: '/dataSources', message: '查询模式组合超过4096' }),
    );
  });
});

describe('metric-field-time', (): void => {
  type DetailsPage = RawPageFixture<{
    'rejection-details': {
      source: {
        query: {
          body?: { dsl_list: Array<Record<string, unknown>> };
          filterBindings: Record<string, Record<string, unknown>>;
          queryModes?: unknown;
        };
      };
    };
    'rejection-overview': { source: { records: Record<string, unknown> } };
  }> & { filters: Array<Record<string, unknown>> };
  const load = (): DetailsPage => {
    const page: DetailsPage = JSON.parse(
      readFileSync('packages/page/fixtures/compat/business-rejection-details.json', 'utf8'),
    );
    const query = page.dataSources['rejection-details'].source.query;
    requiredFixture(query.body, 'body').dsl_list = [
      {
        output_dims: requiredFixture(query.body, 'body').dsl_list[0].output_fields,
        output_metrics: [],
        filter: { dims: [], metrics: [] },
        order: {},
      },
    ];
    return page;
  };
  it('accepts a named approval time with no statistical filter.time', (): void => {
    const page = load();
    const before = structuredClone(page);
    expect(parsePage(page).errors).toEqual([]);
    expect(page).toEqual(before);
  });
  it.each(['queryField', 'valueFormat'])(
    'rejects an incomplete named time target missing %s',
    (key): void => {
      const page = load();
      delete page.dataSources['rejection-details'].source.query.filterBindings.mtime[key];
      expect(parsePage(page).errors).toContainEqual(
        expect.objectContaining({ message: '字段时间绑定必须同时声明 queryField 和 valueFormat' }),
      );
    },
  );
  it('rejects field-time bindings before 6.68', (): void => {
    const page = load();
    page.schemaVersion = '6.67';
    expect(parsePage(page).ok).toBe(false);
  });
  it('retains explicit local-only record time filters at 6.66', (): void => {
    const page = load();
    page.schemaVersion = '6.66';
    page.dataSources['rejection-overview'].source.records.maxRows = 100000;
    delete page.dataSources['rejection-details'].source.query.filterBindings.mtime;
    page.dataSources['rejection-overview'].source.records.timeFilters = {
      mtime: { field: 'biz-approve-time', valueFormat: 'datetime' },
    };
    expect(parsePage(page).errors).toEqual([]);
  });
  it('rejects mixing period policy with a named time field', (): void => {
    const page = load();
    page.filters[0].display = 'period';
    page.filters[0].default = { mode: 'month', value: '2026-09' };
    page.dataSources['rejection-details'].source.query.filterBindings.mtime.periodPolicy = {
      kind: 'fixed',
      period: 'month',
    };
    expect(parsePage(page).errors).toContainEqual(
      expect.objectContaining({
        path: '/dataSources/rejection-details/source/query/filterBindings/mtime',
        message: '对象查询不支持指标期间策略',
      }),
    );
  });
  it('detects named time bindings in static query mode cases', (): void => {
    const page = load();
    const query = page.dataSources['rejection-details'].source.query;
    page.filters.push({
      id: 'mode',
      type: 'dimension',
      dimension: 'mode',
      default: ['a'],
      options: [{ label: 'A', value: 'a' }],
      selection: { mode: 'single', required: true },
    });
    query.queryModes = {
      filterId: 'mode',
      cases: { a: { body: query.body, filterBindings: query.filterBindings } },
    };
    delete query.body;
    delete (query as { filterBindings?: unknown }).filterBindings;
    expect(parsePage(page).errors).toEqual([]);
    page.schemaVersion = '6.67';
    expect(parsePage(page).ok).toBe(false);
  });

  it('rejects minute precision rather than widening it to complete calendar days', (): void => {
    const page = load();
    page.filters[0].precision = 'datetime';
    page.filters[0].default = { from: '2026-09-01T10:00', to: '2026-09-01T11:00' };
    expect(parsePage(page).errors).toContainEqual(
      expect.objectContaining({ message: '字段时间绑定仅支持日或月精度筛选' }),
    );
  });
});

describe('time-param-bindings', (): void => {
  const validate = __m_validate_2;
  const document = (): TimeParamDoc =>
    JSON.parse(readFileSync('packages/page/fixtures/contract-valid/time-params-page.json', 'utf8'));
  it('6.4 时间参数及具名、兼容查询窗口通过完整校验', (): void =>
    expect(validate(document())).toEqual([]));
  interface TimeParamDoc {
    schemaVersion: string;
    params: Array<Record<string, unknown>>;
    filters?: Array<Record<string, unknown>>;
    dataSources: Record<
      string,
      {
        source: {
          query: {
            body: { dsl_list: Array<{ filter: { time?: Record<string, unknown> } }> };
            filterBindings?: Record<string, unknown>;
            paramBindings: Record<string, { target?: string; window?: Record<string, unknown> }>;
          };
        };
      }
    >;
  }
  it.each<readonly [string, (p: TimeParamDoc) => void]>([
    [
      '版本下限',
      (p): void => {
        p.schemaVersion = '6.2';
      },
    ],
    [
      '非法月份',
      (p): void => {
        p.params[0].default = '2026-13';
      },
    ],
    [
      '非法日期',
      (p): void => {
        p.params[0].granularity = 'date';
        p.params[0].default = '2026-02-29';
      },
    ],
    [
      '未知参数',
      (p): void => {
        p.params[0].id = 'other';
      },
    ],
    [
      '可选时间不能放开查询',
      (p): void => {
        p.params[0].required = false;
      },
    ],
    [
      '维度不能绑时间',
      (p): void => {
        p.params[0].type = 'dimension';
        delete p.params[0].granularity;
      },
    ],
    [
      '同目标双来源',
      (p): void => {
        p.params.push({ ...p.params[0], id: 'other' });
        p.dataSources.current.source.query.paramBindings.other = {
          target: 'time',
          window: { kind: 'period', unit: 'month' },
        };
      },
    ],
    [
      '静态起止冲突',
      (p): void => {
        requiredFixture(
          p.dataSources.current.source.query.body.dsl_list[0].filter.time,
          'time',
        ).start = '2026-01';
      },
    ],
    [
      '缺少查询粒度',
      (p): void => {
        delete p.dataSources.current.source.query.body.dsl_list[0].filter.time;
      },
    ],
    [
      '不转换查询粒度',
      (p): void => {
        requiredFixture(
          p.dataSources.current.source.query.body.dsl_list[0].filter.time,
          'time',
        ).period = 'day';
      },
    ],
    [
      '月参数不能推断日',
      (p): void => {
        requiredFixture(
          p.dataSources.current.source.query.paramBindings['report-month'].window,
          'window',
        ).unit = 'day';
      },
    ],
    [
      '不读取最新期',
      (p): void => {
        p.dataSources.current.source.query.paramBindings['report-month'].window = {
          kind: 'latest',
        };
      },
    ],
    [
      '不可双控',
      (p): void => {
        p.filters = [{ id: 'date-filter', type: 'timeRange' }];
        p.dataSources.current.source.query.filterBindings = { 'date-filter': { target: 'time' } };
      },
    ],
    [
      '零滚动期',
      (p): void => {
        requiredFixture(
          p.dataSources.rolling.source.query.paramBindings['report-month'].window,
          'window',
        ).n = 0;
      },
    ],
    [
      '默认窗口越界',
      (p): void => {
        p.params[0].default = '0001-01';
      },
    ],
  ])('%s被拒绝', (_, mutate): void => {
    const raw = document();
    mutate(raw);
    expect(validate(raw).length).toBeGreaterThan(0);
  });

  it.each(['yearToDate', 'monthToDate'])('%s 从6.4引入且不接受unit', (kind): void => {
    const raw = document();
    raw.dataSources.current.source.query.paramBindings['report-month'].window = { kind };
    expect(validate(raw)).toEqual([]);
    raw.schemaVersion = '6.3';
    expect(validate(raw).some((e): boolean => e.path === '/schemaVersion')).toBe(true);
    raw.schemaVersion = '6.5';
    raw.dataSources.current.source.query.paramBindings['report-month'].window.unit = 'year';
    expect(validate(raw).length).toBeGreaterThan(0);
  });
  it('6.5 保留toDate窗口语义', (): void => {
    const raw = document();
    raw.schemaVersion = '6.5';
    for (const d of Object.values(raw.dataSources) as Array<{
      source: { query: { paramBindings: Record<string, { window: Record<string, unknown> }> } };
    }>) {
      const b = d.source.query.paramBindings['report-month'];
      if (b.window.kind === 'yearToDate' || b.window.kind === 'monthToDate') {
        b.window = { kind: 'toDate', unit: b.window.kind === 'yearToDate' ? 'year' : 'month' };
      }
    }
    expect(validate(raw)).toEqual([]);
  });
});

interface TimePointInput {
  schemaVersion: string;
  filters: Array<Record<string, unknown>>;
}

describe('time-point-min', (): void => {
  const load = (): TimePointInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/time-point-min-page.json', import.meta.url),
        'utf8',
      ),
    );
  describe('timePoint.min', (): void => {
    it('accepts both inclusive month/date bounds and preserves older unbounded pages', (): void => {
      const page = load();
      page.filters[0].default = '2020-06';
      expect(validateInternalPage(page)).toEqual([]);
      delete page.filters[0].min;
      delete page.filters[1].min;
      page.schemaVersion = '6.23';
      expect(validateInternalPage(page)).toEqual([]);
    });
    it.each([
      ['min', '2020-13', '有效月份'],
      ['min', '2020-06-01', 'YYYY-MM'],
      ['default', '2020-05', '不得早于'],
      ['default', '2019-12', '不得早于'],
    ])('rejects month %s=%s', (key, value, message): void => {
      const page = load();
      page.filters[0][key] = value;
      expect(validateInternalPage(page)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: `/filters/0/${key}`,
            message: expect.stringContaining(message),
          }),
        ]),
      );
    });
    it('rejects invalid date minima and defaults before the day boundary', (): void => {
      const page = load();
      page.filters[1].min = '2020-02-30';
      expect(validateInternalPage(page).some((e): boolean => e.path === '/filters/1/min')).toBe(
        true,
      );
      page.filters[1].min = '2020-06-15';
      page.filters[1].default = '2020-06-14';
      expect(
        validateInternalPage(page).some(
          (e): boolean => e.path === '/filters/1/default' && e.message.includes('不得早于'),
        ),
      ).toBe(true);
    });
    it('gates the new declaration at 6.24', (): void => {
      const page = load();
      page.schemaVersion = '6.23';
      expect(
        validateInternalPage(page).some((e): boolean => e.message.includes('由 6.24 引入')),
      ).toBe(true);
    });
    it('rejects lower initialParam values through public initialization', (): void => {
      const page: RawPageFixture & { filters: Array<Record<string, unknown>> } = JSON.parse(
        readFileSync(
          new URL(
            '../../../pages/business/report/sdt/business-sdt-report-monthly.json',
            import.meta.url,
          ),
          'utf8',
        ),
      );
      delete page.filters[0].default;
      page.filters[0].initialParam = 'month';
      page.params = {
        query: { times: [{ id: 'month', granularity: 'month', start: '2020-05', end: '2020-05' }] },
      };
      const result = resolvePageParams(page);
      expect(result.ok).toBe(false);
      expect(resolvePageParams(page, { month: { start: '2020-06', end: '2020-06' } }).ok).toBe(
        true,
      );
    });
  });
});

describe('time-point-no-future', (): void => {
  const load = (): TimePointInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/time-point-no-future.json', import.meta.url),
        'utf8',
      ),
    );
  beforeEach((): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15, 12));
  });
  afterEach((): ReturnType<typeof vi.useRealTimers> => vi.useRealTimers());

  it('允许当前期间，拒绝未来月份和日期；未声明时保持原有能力', (): void => {
    expect(validateInternalPage(load())).toEqual([]);
    expect(validateTimePointValue('2026-10', 'month', undefined, true)).toBeUndefined();
    expect(validateTimePointValue('2026-11', 'month', undefined, true)).toContain('不得晚于');
    expect(validateTimePointValue('2026-10-15', 'date', undefined, true)).toBeUndefined();
    expect(validateTimePointValue('2026-10-16', 'date', undefined, true)).toContain('不得晚于');
    expect(validateTimePointValue('2027-01', 'month')).toBeUndefined();
    expect(validateTimePointValue('2027-01', 'month', undefined, false)).toBeUndefined();
  });

  it('月份上限随时间推进，并与已有下限共同生效', (): void => {
    vi.setSystemTime(new Date(2026, 10, 1));
    expect(validateTimePointValue('2026-11', 'month', '2020-06', true)).toBeUndefined();
    expect(validateTimePointValue('2020-05', 'month', '2020-06', true)).toContain('不得早于');
    expect(validateTimePointValue('2026-12', 'month', '2020-06', true)).toContain('不得晚于');
  });

  it('非法默认值和旧版本声明拒绝；页面参数不能绕过上限', (): void => {
    const page = load();
    page.filters[0].default = '2026-11';
    expect(validateInternalPage(page)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/filters/0/default',
          message: expect.stringContaining('不得晚于'),
        }),
      ]),
    );
    page.filters[0].default = '2026-10';
    page.schemaVersion = '6.24';
    expect(
      validateInternalPage(page).some((e): boolean => e.message.includes('由 6.25 引入')),
    ).toBe(true);
    const paramPage: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../pages/business/report/sdt/commercial-sdt-efficiency-ultimate-monthly.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    expect(resolvePageParams(paramPage).ok).toBe(true);
    expect(
      resolvePageParams(paramPage, { 'report-period': { start: '2026-11', end: '2026-11' } }).ok,
    ).toBe(false);
  });

  it('跨月不改变契约中的未来值校验回执', (): void => {
    const invalid = load();
    invalid.filters[0].default = '9999-12';
    const october = validateInternalPage(invalid);
    vi.setSystemTime(new Date(2026, 10, 1));
    expect(validateInternalPage(invalid)).toEqual(october);
  });
});

describe('period-comparison-query-page', (): void => {
  interface ComparisonMember {
    source: {
      query: { filterBindings: Record<string, { periodComparison: Record<string, string> }> };
    };
  }
  type ComparisonPage = RawComponentPage<
    { columns: Array<{ field: { field: string }; filterable?: unknown }> },
    {
      previous: ComparisonMember;
      current: ComparisonMember;
      comparison: {
        fields: Record<string, { nullable?: boolean }>;
        compute: Array<{ output: string; minuend?: string }>;
        source: Record<string, unknown> & {
          members: { previous: { canSelectPage?: boolean } };
          ordering: { sortableFields: string[] };
          projection: Record<string, { onMissing?: string }>;
        };
      };
    }
  >;
  const document = (): ComparisonPage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/period-comparison-query-page.json', import.meta.url),
        'utf8',
      ),
    );
  it('accepts a complete query-paged comparison without mutating the author document', (): void => {
    const raw = document();
    const before = structuredClone(raw);
    expect(parsePage(raw)).toMatchObject({ ok: true });
    expect(raw).toEqual(before);
  });
  it.each([
    'version',
    'legacy',
    'records',
    'fact',
    'role',
    'owner',
    'missing-binding',
    'computed-filter',
    'computed-sort',
    'forward-input',
    'overwrite',
    'nonnullable-output',
    'missing-zero-key',
    'unknown-operator',
  ])('rejects an invalid comparison contract: %s', (kind): void => {
    const raw = document();
    const data = raw.dataSources.comparison;
    const source = data.source;
    if (kind === 'version') {
      raw.schemaVersion = '6.77';
    }
    if (kind === 'legacy') {
      source.pagination = { pageSize: 10 };
      source.fallback = { maxRows: 1000 };
    }
    if (kind === 'records') {
      source.records = { maxBytes: 4096, timeoutMs: 1000 };
    }
    if (kind === 'fact') {
      raw.dataSources.previous.source.query.filterBindings.period.periodComparison.fact = 'other';
    }
    if (kind === 'role') {
      raw.dataSources.current.source.query.filterBindings.period.periodComparison.kind =
        'previousPeriod';
    }
    if (kind === 'owner') {
      source.members.previous.canSelectPage = true;
    }
    if (kind === 'missing-binding') {
      delete raw.dataSources.previous.source.query.filterBindings.period;
    }
    if (kind === 'computed-filter') {
      raw.sections[0].components[0].props.columns[4].filterable = { mode: 'numberRange' };
    }
    if (kind === 'computed-sort') {
      source.ordering.sortableFields.push('previous-growth');
    }
    if (kind === 'forward-input') {
      data.compute[0].minuend = 'previous-growth';
    }
    if (kind === 'overwrite') {
      data.compute[0].output = 'current-sales';
    }
    if (kind === 'nonnullable-output') {
      data.fields['previous-growth'].nullable = false;
    }
    if (kind === 'missing-zero-key') {
      source.projection.customer.onMissing = 'zero';
    }
    if (kind === 'unknown-operator') {
      (data as { compute: unknown[] }).compute = [
        { op: 'unionKeys', sources: ['current'], keys: ['customer'] },
      ];
    }
    expect(parsePage(raw).ok).toBe(false);
  });
  it('gates comparison membership even when the table does not calculate fields', (): void => {
    const raw = document();
    const data = raw.dataSources.comparison;
    const outputs = new Set(data.compute.map((op: { output: string }): string => op.output));
    delete (data as { compute?: unknown }).compute;
    for (const field of outputs) {
      delete data.fields[field as string];
    }
    for (const projection of Object.values(data.source.projection) as Array<{
      onMissing?: string;
    }>) {
      delete projection.onMissing;
    }
    raw.sections[0].components[0].props.columns =
      raw.sections[0].components[0].props.columns.filter(
        (col: { field: { field: string } }): boolean => !outputs.has(col.field.field),
      );
    expect(parsePage(raw)).toMatchObject({ ok: true });
    raw.schemaVersion = '6.77';
    expect(parsePage(raw).ok).toBe(false);
  });
});

describe('time-params', (): void => {
  describe('确定性日历窗口，不读取系统日期或最新数据期', (): void => {
    it.each([
      ['2026-03', { kind: 'yearToDate' }, '2026-01', '2026-03'],
      ['2024-02-29', { kind: 'yearToDate' }, '2024-01-01', '2024-02-29'],
      ['2024-02-29', { kind: 'monthToDate' }, '2024-02-01', '2024-02-29'],
      ['2026-03', { kind: 'monthToDate' }, '2026-03', '2026-03'],
      ['2026-03', { kind: 'period', unit: 'month' }, '2026-03', '2026-03'],
      ['2026-01', { kind: 'period', unit: 'month', offset: -1 }, '2025-12', '2025-12'],
      ['2026-03', { kind: 'period', unit: 'year', offset: -1 }, '2025-01', '2025-12'],
      ['2026-03', { kind: 'lastN', unit: 'month', n: 12 }, '2025-04', '2026-03'],
      ['2026-03', { kind: 'toDate', unit: 'year' }, '2026-01', '2026-03'],
      ['2024-03-01', { kind: 'lastN', unit: 'day', n: 7 }, '2024-02-24', '2024-03-01'],
      ['2024-02-29', { kind: 'period', unit: 'month' }, '2024-02-01', '2024-02-29'],
      ['2024-02-29', { kind: 'period', unit: 'year', offset: -1 }, '2023-01-01', '2023-12-31'],
      ['2026-03-15', { kind: 'toDate', unit: 'month' }, '2026-03-01', '2026-03-15'],
    ] as const)('%s / %j', (value, window, start, end): void => {
      expect(resolveTimeWindow(value, window)).toEqual({ start, end });
    });
    it.each(['2026-02-29', '2026-13', '202603', '0000-01', '2026-03-01T00:00:00Z'])(
      '拒绝非法时间 %s',
      (value): void => {
        expect((): { start: string; end: string } => resolveTimeWindow(value, { kind: 'period', unit: 'month' })).toThrow();
      },
    );
    it('不猜测月内日期且拒绝越界年份', (): void => {
      expect((): { start: string; end: string } => resolveTimeWindow('2026-03', { kind: 'period', unit: 'day' })).toThrow();
      expect((): { start: string; end: string } => resolveTimeWindow('0001-01', { kind: 'lastN', unit: 'month', n: 2 })).toThrow();
    });
  });
});
