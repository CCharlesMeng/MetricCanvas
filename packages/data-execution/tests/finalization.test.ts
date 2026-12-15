import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureDocument, fixtureValue } from './fixtures/required';
import { parsePage, type PageDocument } from '@metriccanvas/page';
import type {
  QueryDataSourceFieldDefinition,
  FilterDeclaration,
  Page,
} from '@metriccanvas/page/internal';
import {
  resolveFinalizationDates,
  type FinalizationSourceDefinition,
} from '../src/finalization/finalization';
import { initialFilterValues } from '../src/query/filter-values';
import { createPageDataExecutor } from '../src/execute';
import { createDqeGateway } from '../src/dqe';
import type { DataGatewayResult, RuntimeDataGateway } from '../src/ports';

const now = new Date(2026, 10, 9, 12);
const source: FinalizationSourceDefinition = {
  body: { dsl_list: [{ object: 'synthetic-cutoffs' }] },
  nameField: '名称',
  dateField: '截止日期',
};
const filters: FilterDeclaration[] = [
  {
    id: 'period',
    type: 'timeRange',
    display: 'period',
    precision: 'month',
    default: { mode: 'month', finalizationName: '经营数据' },
  },
];
const page = { id: 'finalization-test', filters };
function gateway(
  rows: Record<string, string | null>[] = [{ name: '经营数据', date: '2026-10-18' }],
): RuntimeDataGateway {
  return {
    finalizationSource: source,
    fetchData: vi.fn(async (): Promise<{ rows: Record<string, string | null>[] }> => ({ rows })),
  };
}
function document(): PageDocument {
  const value = fixtureDocument(
    readFileSync(
      new URL('../../page/fixtures/contract-valid/dashboard-period-filter.json', import.meta.url),
      'utf8',
    ),
  );
  value.schemaVersion = '6.104';
  fixtureValue(value.filters)[0].default = filters[0].default;
  return value;
}
afterEach((): void => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('page-scoped finalization initialization', (): void => {
  it('queries once for the entire group and preserves the configured query', async (): Promise<void> => {
    const base = gateway([
      { name: '经营数据', date: '2026-10-18' },
      { name: '审批数据', date: '2026-09-30' },
    ]);
    const configured = structuredClone(source);
    const declarations: FilterDeclaration[] = [
      ...filters,
      {
        id: 'date',
        type: 'timePoint',
        granularity: 'date',
        default: { finalizationName: '审批数据' },
      },
    ];
    const dates = await resolveFinalizationDates({ ...page, filters: declarations }, base, now);
    expect(Object.fromEntries(dates)).toEqual({ 经营数据: '2026-10-18', 审批数据: '2026-09-30' });
    expect(base.fetchData).toHaveBeenCalledTimes(1);
    expect(base.fetchData).toHaveBeenCalledWith(
      expect.objectContaining({
        language: 'dqe',
        body: source.body,
        fieldMappings: expect.objectContaining({
          date: expect.objectContaining({ queryField: '截止日期' }),
        }),
      }),
      { pageId: page.id },
      expect.any(AbortSignal),
    );
    expect(source).toEqual(configured);
    expect(initialFilterValues(declarations, now, undefined, 0, dates).get('date')).toEqual({
      type: 'timePoint',
      granularity: 'date',
      value: '2026-09-30',
    });
  });
  it.each([
    ['year', '2026-01', '2026-12'],
    ['quarter', '2026-10', '2026-12'],
    ['month', '2026-10', '2026-10'],
    ['last12Months', '2025-11', '2026-10'],
  ] as const)('adapts a day to complete %s periods', async (mode, from, to): Promise<void> => {
    const declarations: FilterDeclaration[] = [
      {
        ...(filters[0] as Extract<FilterDeclaration, { type: 'timeRange' }>),
        default: { mode, finalizationName: '经营数据' },
      },
    ];
    const dates = await resolveFinalizationDates(
      { ...page, filters: declarations },
      gateway(),
      now,
    );
    expect(initialFilterValues(declarations, now, undefined, 0, dates).get('period')).toMatchObject(
      { type: 'timeRange', from, to, selection: { mode } },
    );
  });
  it.each(['date', 'month'] as const)(
    'adapts timePoint and ordinary ranges to %s',
    async (granularity): Promise<void> => {
      const declarations: FilterDeclaration[] = [
        { id: 'point', type: 'timePoint', granularity, default: { finalizationName: '经营数据' } },
        {
          id: 'range',
          type: 'timeRange',
          precision: granularity,
          default: { finalizationName: '经营数据' },
        },
      ];
      const dates = await resolveFinalizationDates(
        { ...page, filters: declarations },
        gateway(),
        now,
      );
      const values = initialFilterValues(declarations, now, undefined, 0, dates);
      const date = granularity === 'month' ? '2026-10' : '2026-10-18';
      expect(values.get('point')).toMatchObject({ value: date });
      expect(values.get('range')).toMatchObject({ from: date, to: date });
    },
  );
  it.each(
    [
      [],
      [{ name: '其他', date: '2026-10-18' }],
      [{ name: '经营数据', date: null }],
      [{ name: '经营数据', date: '2026-02-30' }],
      [
        { name: '经营数据', date: '2026-10-18' },
        { name: '经营数据', date: '2026-09-30' },
      ],
    ].map((rows): [Array<{ name: string; date: string }> | Array<{ name: string; date: null }>] => [
      rows,
    ]),
  )(
    'falls back to the captured current date for missing or invalid records',
    async (rows): Promise<void> => {
      const dates = await resolveFinalizationDates(page, gateway(rows), now);
      expect(dates.get('经营数据')).toBe('2026-11-09');
    },
  );
  it('accepts identical duplicate records and trims names', async (): Promise<void> => {
    const dates = await resolveFinalizationDates(
      page,
      gateway([
        { name: ' 经营数据 ', date: '2026-10-18' },
        { name: '经营数据', date: '2026-10-18' },
      ]),
      now,
    );
    expect(dates.get('经营数据')).toBe('2026-10-18');
  });
  it('falls back on failed, unconfigured and partial queries', async (): Promise<void> => {
    const failed: RuntimeDataGateway = {
      ...gateway(),
      fetchData: vi.fn().mockRejectedValue(new Error('private upstream failure')),
    };
    const partial: RuntimeDataGateway = {
      ...gateway(),
      fetchData: vi.fn().mockResolvedValue({ rows: [], totalCount: 3 }),
    };
    const unconfigured: RuntimeDataGateway = { fetchData: vi.fn() };
    for (const base of [failed, partial, unconfigured]) {
      expect((await resolveFinalizationDates(page, base, now)).get('经营数据')).toBe('2026-11-09');
    }
    expect(unconfigured.fetchData).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 180_000],
    [10, 180_000],
    [60_000, 180_000],
    [240_000, 240_000],
  ])(
    'times out configured %s ms after %s ms even if an adapter ignores cancellation',
    async (timeoutMs, effectiveMs): Promise<void> => {
      vi.useFakeTimers();
      const base: RuntimeDataGateway = {
        ...gateway(),
        finalizationSource: { ...source, timeoutMs },
        fetchData: (): Promise<DataGatewayResult> => new Promise((): void => {}),
      };
      const pending = resolveFinalizationDates(page, base, now);
      let settled = false;
      void pending.then((): void => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(effectiveMs - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending).get('经营数据')).toBe('2026-11-09');
    },
  );
  it('cancels an obsolete page without publishing a fallback', async (): Promise<void> => {
    const controller = new AbortController();
    const base: RuntimeDataGateway = {
      ...gateway(),
      fetchData: (): Promise<DataGatewayResult> => new Promise((): void => {}),
    };
    const pending = resolveFinalizationDates(page, base, now, controller.signal);
    controller.abort(new Error('page disposed'));
    await expect(pending).rejects.toThrow('page disposed');
  });
  it('does not cache across page instances or query ordinary pages', async (): Promise<void> => {
    const base = gateway();
    await resolveFinalizationDates(page, base, now);
    await resolveFinalizationDates(page, base, now);
    expect(base.fetchData).toHaveBeenCalledTimes(2);
    await resolveFinalizationDates({ id: 'ordinary' }, base, now);
    expect(base.fetchData).toHaveBeenCalledTimes(2);
  });
  it('validates resolved dates against the real clock and falls back when future dates are disabled', async (): Promise<void> => {
    const declaration: FilterDeclaration = {
      id: 'point',
      type: 'timePoint',
      granularity: 'date',
      default: { finalizationName: '经营数据' },
    };
    const values = initialFilterValues(
      [declaration],
      now,
      undefined,
      0,
      new Map([['经营数据', '2027-01-01']]),
    );
    expect(values.get('point')).toMatchObject({ value: '2026-11-09' });
  });
  it('falls back when a calendar-valid cutoff cannot produce the requested twelve-month window', (): void => {
    const declaration: FilterDeclaration = {
      id: 'period',
      type: 'timeRange',
      display: 'period',
      precision: 'month',
      default: { mode: 'last12Months', finalizationName: '经营数据' },
    };
    expect(
      initialFilterValues(
        [declaration],
        now,
        undefined,
        0,
        new Map([['经营数据', '0001-01-01']]),
      ).get('period'),
    ).toMatchObject({ from: '2025-12', to: '2026-11' });
  });
  it('uses the earliest valid date this year regardless of array and response order', async (): Promise<void> => {
    const declaration: FilterDeclaration = {
      id: 'period',
      type: 'timeRange',
      display: 'period',
      precision: 'month',
      default: { mode: 'month', finalizationName: ['收入', '去年', '无效', ' 利润 ', '缺失'] },
    };
    const base = gateway([
      { name: '收入', date: '2026-10-18' },
      { name: '无效', date: '2026-02-30' },
      { name: '利润', date: '2026-09-30' },
      { name: '去年', date: '2025-12-31' },
    ]);
    const point: FilterDeclaration = {
      id: 'date',
      type: 'timePoint',
      granularity: 'date',
      default: { finalizationName: '缺失' },
    };
    const declarations = [declaration, point];
    const dates = await resolveFinalizationDates({ ...page, filters: declarations }, base, now);
    expect(base.fetchData).toHaveBeenCalledTimes(1);
    expect(dates.has('缺失')).toBe(false);
    const values = initialFilterValues(declarations, now, undefined, 0, dates);
    expect(values.get('period')).toMatchObject({ from: '2026-09', to: '2026-09' });
    expect(values.get('date')).toMatchObject({ value: '2026-11-09' });
  });
  it('falls back to the current month when no name has a valid date this year', async (): Promise<void> => {
    const declaration: FilterDeclaration = {
      id: 'period',
      type: 'timeRange',
      display: 'period',
      precision: 'month',
      default: { mode: 'last12Months', finalizationName: ['去年', '缺失'] },
    };
    const base = gateway([{ name: '去年', date: '2025-12-31' }]);
    const dates = await resolveFinalizationDates({ ...page, filters: [declaration] }, base, now);
    expect(
      initialFilterValues([declaration], now, undefined, 0, dates).get('period'),
    ).toMatchObject({ from: '2025-12', to: '2026-11' });
  });
  it('shares the array cutoff with one-shot prefetch when a name is absent', async (): Promise<void> => {
    const metadata = document();
    metadata.schemaVersion = '6.140';
    metadata.filters = [
      {
        id: 'period-filter',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        default: { mode: 'month', finalizationName: ['收入', '利润', '缺失'] },
      },
    ];
    const base: RuntimeDataGateway = {
      ...gateway(),
      fetchData: vi.fn<RuntimeDataGateway['fetchData']>(
        async (query): Promise<{ rows: Array<{ name: string; date: string }> }> =>
          query.fieldMappings.name
            ? {
                rows: [
                  { name: '收入', date: '2026-10-18' },
                  { name: '利润', date: '2026-09-30' },
                ],
              }
            : { rows: [] },
      ),
    };
    await createPageDataExecutor({ gateway: base, now }).execute(metadata);
    const calls = vi.mocked(base.fetchData).mock.calls;
    expect(
      calls.filter(([query]): QueryDataSourceFieldDefinition => query.fieldMappings.name),
    ).toHaveLength(1);
    expect(
      calls.some(([query]): boolean =>
        query.filterValues.some(
          (value): boolean => value.target === 'time' && value.value.from.startsWith('2026-09'),
        ),
      ),
    ).toBe(true);
  });
  it('uses the configured DQE transport and normalizes external name/date fields', async (): Promise<void> => {
    const fetchImpl = vi.fn(
      async (): Promise<Response> =>
        new Response(
          JSON.stringify({
            retCode: 'CBC.0000',
            results: [
              {
                code: 'SUCCESS',
                data: [{ 名称: '经营数据', 截止日期: '2026-10-18' }],
                total_count: 1,
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    );
    const base = createDqeGateway({
      endpoint: 'https://example.test/dqe',
      finalizationSource: source,
      fetchImpl,
    });
    expect((await resolveFinalizationDates(page, base, now)).get('经营数据')).toBe('2026-10-18');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('shares the finalization path with one-shot prefetch', async (): Promise<void> => {
    const metadata = document();
    const base: RuntimeDataGateway = {
      ...gateway(),
      fetchData: vi.fn<RuntimeDataGateway['fetchData']>(
        async (query): Promise<{ rows: Array<{ name: string; date: string }> }> =>
          query.fieldMappings.name
            ? { rows: [{ name: '经营数据', date: '2026-10-18' }] }
            : { rows: [] },
      ),
    };
    expect(parsePage(metadata).ok).toBe(true);
    await createPageDataExecutor({ gateway: base, now }).execute(metadata);
    const calls = vi.mocked(base.fetchData).mock.calls;
    expect(calls[0][0].fieldMappings.name).toBeDefined();
    expect(
      calls
        .slice(1)
        .some(([query]): boolean =>
          query.filterValues.some(
            (value): boolean => value.target === 'time' && value.value.from.startsWith('2026-10'),
          ),
        ),
    ).toBe(true);
    expect(
      (fixtureValue(metadata.filters)[0] as Extract<FilterDeclaration, { type: 'timeRange' }>)
        .default,
    ).toEqual({ mode: 'month', finalizationName: '经营数据' });
  });
});
