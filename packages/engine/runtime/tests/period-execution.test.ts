import { readFileSync } from 'node:fs';
import { type Mock, afterEach, expect, it, vi, describe } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import {
  type DisplaySnapshot,
  type Page,
  resolvePeriodSelection,
  type DisplayInputsSnapshot,
  type DataSnapshot,
  type FilterDeclaration,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import {
  type FilterValue,
  initialFilterValues,
  createSourceProgram,
} from '@metriccanvas/data-execution/runtime';
import { createFilterState, parseFilterSearch } from '../src/filter-state';
import { orchestrate } from '../src/orchestrator';
import { prepareExportSnapshots } from '../src/export-snapshots';
import { type DataGateway } from '../src/ports';
import {
  createPeriodComparisonPreview,
  comparisonInputs,
} from '../../../../apps/playground/fixtures/period-comparison';
import { createQueryComparisonPreview } from '../../../../apps/playground/fixtures/query-comparison-gateway';
import { executionSourceKey } from '../src/execution';
import type { DataGatewayResult } from '@metriccanvas/data-execution';
import periodPage from '../../../../pages/capabilities/filters/filters-period-and-finalization.json';
import dashboardPeriod from '../../../page/fixtures/contract-valid/dashboard-period-filter.json';
import { type FixtureBatch, requiredFixture } from './required-fixture';

type PeriodConditions = Map<string, { type: 'timeRange' } & ReturnType<typeof resolvePeriodSelection>>;

describe('period-execution', (): void => {
  function page(): Page {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/contract-valid/dashboard-period-filter.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  function gateway(): { fetchData: Mock<DataGateway['fetchData']> } {
    return {
      fetchData: vi.fn<DataGateway['fetchData']>(async (): Promise<FixtureBatch<{ entry: string; amount: number }>> => ({
        rows: [{ entry: 'fixture', amount: 42 }],
        totalCount: 1,
      })),
    };
  }
  afterEach((): typeof vi => vi.useRealTimers());
  it('mode changes refetch a different grain for the same window and leave the unbound query cached', async (): Promise<void> => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 11, 15));
    const p = page();
    const g = gateway();
    const state = createFilterState(initialFilterValues(p.filters ?? []), p.filters);
    const stream = orchestrate(p, g, state);
    const off = stream.subscribe((): void => {});
    await vi.waitFor((): void => expect(g.fetchData).toHaveBeenCalledTimes(2));
    state.write('period-filter', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'year', value: '2025' }, new Date()),
    });
    await vi.waitFor((): void => expect(g.fetchData).toHaveBeenCalledTimes(3));
    state.write('period-filter', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'last12Months' }, new Date()),
    });
    await vi.waitFor((): void => expect(g.fetchData).toHaveBeenCalledTimes(4));
    expect(
      g.fetchData.mock.calls.filter(([query]): boolean => query.filterValues.length === 0),
    ).toHaveLength(1);
    let selection: unknown;
    state.subscribe((v): FilterValue | undefined => (selection = v.get('period-filter')))();
    expect(selection).toMatchObject({ selection: { mode: 'last12Months' } });
    off();
  });
  it('dynamic period defaults never reuse an initial snapshot with an unrecorded historical clock', (): void => {
    const p = page();
    const source = p.dataSources.sales.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    source.initial = {
      capturedAt: '2025-10-15T00:00:00Z',
      rows: [{ entry: 'stale', amount: 999 }],
      totalCount: 1,
    };
    const program = createSourceProgram(p, { gateway: gateway() });
    expect(
      program
        .initialSnapshots({ roots: ['sales'], conditions: initialFilterValues(p.filters ?? []) })
        .get('sales'),
    ).toEqual({ status: 'loading' });
    program.dispose();
  });
  it('reuses fixed-month results when only the selection mode changes for the same window', async (): Promise<void> => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 15));
    const input = structuredClone(dashboardPeriod);
    input.schemaVersion = '6.95';
    const query = input.dataSources.sales.source.query;
    Object.assign(query.filterBindings['period-filter'], {
      periodPolicy: { kind: 'fixed', period: 'month' },
    });
    Reflect.deleteProperty(query.body.dsl_list[0].filter.time, 'period');
    const parsed = parsePage(input);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const p = parsed.page;
    const g = gateway();
    const state = createFilterState(initialFilterValues(p.filters ?? []), p.filters);
    const stream = orchestrate(p, g, state);
    let status: string | undefined;
    const off = stream.subscribe((snapshots): 'error' | 'loading' | 'ready' | 'empty' | undefined => (status = snapshots.get('sales')?.status));
    try {
      await vi.waitFor((): void => expect(g.fetchData).toHaveBeenCalledTimes(2));
      state.write('period-filter', {
        type: 'timeRange',
        ...resolvePeriodSelection({ mode: 'year', value: '2025' }, new Date()),
      });
      await vi.waitFor((): void => expect(g.fetchData).toHaveBeenCalledTimes(3));
      await vi.waitFor((): void => expect(status).toBe('ready'));
      state.write('period-filter', {
        type: 'timeRange',
        ...resolvePeriodSelection({ mode: 'last12Months', anchor: '2025-12' }, new Date()),
      });
      await vi.waitFor((): void => expect(status).toBe('ready'));
      expect(g.fetchData).toHaveBeenCalledTimes(3);
    } finally {
      off();
    }
  });
  it('export keeps the applied period when the clock moves into the next month', async (): Promise<void> => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15));
    const p = page();
    const g = gateway();
    const conditions = new Map([
      [
        'period-filter',
        {
          type: 'timeRange' as const,
          ...resolvePeriodSelection({ mode: 'last12Months' }, new Date()),
        },
      ],
    ]);
    vi.setSystemTime(new Date(2026, 10, 1));
    await prepareExportSnapshots(p, g, {
      queries: new Map(),
      filters: conditions,
      signal: new AbortController().signal,
    });
    const query = g.fetchData.mock.calls.find(([q]): boolean =>
      q.filterValues.some((v): v is Extract<typeof v, { target: 'time' }> => v.target === 'time'),
    )?.[0];
    expect(query?.filterValues).toContainEqual({
      target: 'time',
      period: 'month',
      value: { from: '2025-11', to: '2026-10' },
    });
  });
});

describe('period-comparison', (): void => {
  const now = new Date(2026, 9, 29);
  function fixture(): Page {
    const p = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/contract-valid/period-comparison-demo.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!p.ok) {
      throw Error(JSON.stringify(p.errors));
    }
    return p.page;
  }
  function conditions(): PeriodConditions {
    return new Map([
      [
        'period',
        {
          type: 'timeRange' as const,
          ...resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now),
        },
      ],
    ]);
  }
  it('refreshes the unchanged selection when trusted cutoff changes and discards late old receipts', async (): Promise<void> => {
    const page = fixture();
    let inputs: DisplayInputsSnapshot = structuredClone(comparisonInputs);
    let release!: () => void;
    const pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
    let first = true;
    const fetchData = vi.fn<DataGateway['fetchData']>(
      async (): Promise<FixtureBatch<{ customer: string; sales: number; rate: number }>> => {
        if (first) {
          await pending;
          return { rows: [{ customer: 'x', sales: 999, rate: 50 }], totalCount: 1 };
        }
        return { rows: [{ customer: 'x', sales: 200, rate: 50 }], totalCount: 1 };
      },
    );
    const state = createFilterState(conditions(), page.filters, new Map(), {
      displayInputs: (): DisplaySnapshot => inputs,
      now: (): Date => now,
    });
    const stream = orchestrate(page, { fetchData }, state, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => inputs,
      now,
    });
    let snapshot: DataSnapshot | undefined;
    const stop = stream.subscribe((snapshots): void => {
      snapshot = snapshots.get('comparison');
    });
    await vi.waitFor((): void => expect(fetchData).toHaveBeenCalledTimes(3));
    first = false;
    inputs = {
      ...inputs,
      periods: { 'sales-through': { status: 'ready', granularity: 'date', latest: '2026-10-29' } },
    };
    state.refreshContext();
    await vi.waitFor((): void =>
      expect(snapshot).toMatchObject({ status: 'ready', rows: [{ 'current-sales': 200 }] }),
    );
    release();
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));
    expect(snapshot).toMatchObject({ status: 'ready', rows: [{ 'current-sales': 200 }] });
    stop();
  });
  it('cancels comparison work when the runtime unsubscribes', async (): Promise<void> => {
    const page = fixture();
    let aborted = false;
    const fetchData = vi.fn<DataGateway['fetchData']>(
      (_query, _context, signal): Promise<DataGatewayResult> =>
        new Promise((_resolve, reject): void => {
          const onAbort = (): void => {
            aborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          };
          signal?.addEventListener('abort', onAbort, { once: true });
        }),
    );
    const stream = orchestrate(
      page,
      { fetchData },
      createFilterState(conditions(), page.filters),
      undefined,
      undefined,
      { displayInputs: (): DisplaySnapshot => comparisonInputs, now },
    );
    const stop = stream.subscribe((): void => {});
    await vi.waitFor((): void => expect(fetchData).toHaveBeenCalled());
    stop();
    await vi.waitFor((): void => expect(aborted).toBe(true));
  });
  it('exports the full union and preserves errors even with partial report export enabled', async (): Promise<void> => {
    const page = fixture();
    const preview = createPeriodComparisonPreview();
    const snapshots = await prepareExportSnapshots(
      page,
      preview.dataGateway,
      {
        queries: new Map(),
        filters: conditions(),
        signal: new AbortController().signal,
        currentYear: 2026,
        completeSources: [],
        options: { displayInputs: comparisonInputs, now },
      },
    );
    expect(snapshots.get('comparison')).toMatchObject({ status: 'ready', totalCount: 8 });
    const failed = createPeriodComparisonPreview('error');
    const result = await prepareExportSnapshots(
      page,
      failed.dataGateway,
      {
        queries: new Map(),
        filters: conditions(),
        signal: new AbortController().signal,
        currentYear: 2026,
        completeSources: [],
        options: { displayInputs: comparisonInputs, now, allowPartial: true },
      },
    );
    expect(result.get('comparison')?.status).toBe('error');
  });
});

describe('period-comparison-query-page', (): void => {
  const now = new Date(2026, 9, 30);
  function fixture(): Page {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/contract-valid/period-comparison-query-page.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  const conditions = (): PeriodConditions =>
    new Map([
      [
        'period',
        {
          type: 'timeRange' as const,
          ...resolvePeriodSelection({ mode: 'month', value: '2026-10' }, now),
        },
      ],
    ]);
  function expectFirst(snapshot: DataSnapshot | undefined, customer: string): void {
    expect(snapshot).toMatchObject({ status: 'ready', totalCount: 23 });
    if (snapshot?.status === 'ready') {
      expect(snapshot.rows[0].customer).toBe(customer);
    }
  }

  it('changes page while an old request ignores cancellation without mixing its receipts', async (): Promise<void> => {
    const page = fixture();
    const preview = createQueryComparisonPreview();
    let release!: () => void;
    let first = true;
    let aborted = false;
    const pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
    const fetchData = vi.fn<DataGateway['fetchData']>(
      async (query, context, signal): Promise<DataGatewayResult> => {
        if (first) {
          first = false;
          signal?.addEventListener(
            'abort',
            (): void => {
              aborted = true;
            },
            { once: true },
          );
          await pending;
          return preview.dataGateway.fetchData(query, context);
        }
        return preview.dataGateway.fetchData(query, context, signal);
      },
    );
    const state = createFilterState(conditions(), page.filters);
    const stream = orchestrate(page, { fetchData }, state, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => comparisonInputs,
      now,
    });
    let snapshot: DataSnapshot | undefined;
    const stop = stream.subscribe((values): void => {
      snapshot = values.get('comparison');
    });
    try {
      await vi.waitFor((): void => expect(fetchData).toHaveBeenCalled());
      stream.setQueryPage('comparison', 1);
      await vi.waitFor((): void => expectFirst(snapshot, 'C000013'));
      release();
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));
      expect(aborted).toBe(true);
      expectFirst(snapshot, 'C000013');
    } finally {
      release();
      stop();
    }
  });
  it('refreshes a paged comparison when the trusted cutoff changes without a selection change', async (): Promise<void> => {
    const page = fixture();
    const preview = createQueryComparisonPreview();
    let inputs: DisplayInputsSnapshot = structuredClone(comparisonInputs);
    const state = createFilterState(conditions(), page.filters, new Map(), {
      displayInputs: (): DisplaySnapshot => inputs,
      now: (): Date => now,
    });
    const stream = orchestrate(page, preview.dataGateway, state, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => inputs,
      now,
    });
    let snapshot: DataSnapshot | undefined;
    const stop = stream.subscribe((values): void => {
      snapshot = values.get('comparison');
    });
    try {
      await vi.waitFor((): void => expect(snapshot?.status).toBe('ready'));
      inputs = {
        ...inputs,
        periods: {
          'sales-through': { status: 'ready', granularity: 'date', latest: '2026-10-27' },
        },
      };
      state.refreshContext();
      const matchesDate = (query: EffectiveQuery): boolean =>
        query.filterValues.some(
          (value): boolean => value.target === 'time' && value.value.to === '2026-10-27',
        );
      await vi.waitFor((): void => expect(preview.calls.some(matchesDate)).toBe(true));
      await vi.waitFor((): void =>
        expect(snapshot).toMatchObject({ status: 'empty', totalCount: 0 }),
      );
    } finally {
      stop();
    }
  });
  it('exports the entire main domain with calculations and refuses partial comparison export', async (): Promise<void> => {
    const page = fixture();
    const preview = createQueryComparisonPreview();
    const result = await prepareExportSnapshots(
      page,
      preview.dataGateway,
      {
        queries: new Map(),
        filters: conditions(),
        signal: new AbortController().signal,
        currentYear: 2026,
        completeSources: [],
        options: { displayInputs: comparisonInputs, now },
      },
    );
    expect(result.get('comparison')).toMatchObject({ status: 'ready', totalCount: 23 });
    const snapshot = result.get('comparison');
    if (snapshot?.status !== 'ready') {
      throw Error('ready');
    }
    expect(snapshot.rows).toHaveLength(23);
    expect(snapshot.rows[0]['previous-growth']).toBe(75);
    const failed = createQueryComparisonPreview('error');
    const incomplete = await prepareExportSnapshots(
      page,
      failed.dataGateway,
      {
        queries: new Map(),
        filters: conditions(),
        signal: new AbortController().signal,
        currentYear: 2026,
        completeSources: [],
        options: { displayInputs: comparisonInputs, now, allowPartial: true },
      },
    );
    expect(incomplete.get('comparison')?.status).toBe('error');
  });
});

describe('period-filter', (): void => {
  const declarations: FilterDeclaration[] = [
    {
      id: 'period',
      type: 'timeRange',
      display: 'period',
      precision: 'date',
      required: true,
      default: { mode: 'month' },
    },
  ];
  afterEach((): typeof vi => vi.useRealTimers());
  it('restores relative intent with the new month and keeps malformed URLs from clearing required state', (): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15));
    const state = createFilterState(initialFilterValues(declarations), declarations);
    state.write('period', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'last12Months' }, new Date()),
    });
    const url = state.toURL();
    expect(url).toBe('period=last12Months');
    vi.setSystemTime(new Date(2026, 10, 1));
    expect(parseFilterSearch(url, declarations).get('period')).toMatchObject({
      from: '2025-12-01',
      to: '2026-11-30',
      selection: { mode: 'last12Months' },
    });
    state.fromURL('period=quarter:2026-Q5', declarations);
    let value: unknown;
    state.subscribe((v): FilterValue | undefined => (value = v.get('period')))();
    expect(value).toMatchObject({ selection: { mode: 'last12Months' } });
  });
  it('publishes mode-only changes and rejects inconsistent external ranges atomically', (): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 15));
    const state = createFilterState(initialFilterValues(declarations), declarations);
    let count = 0;
    state.subscribe((): number => count++);
    state.write('period', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'year', value: '2025' }, new Date()),
    });
    state.write('period', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'last12Months' }, new Date()),
    });
    expect(count).toBe(3);
    state.write('period', {
      type: 'timeRange',
      from: '2025-01-02',
      to: '2025-12-31',
      selection: { mode: 'year', value: '2025' },
    });
    expect(count).toBe(3);
    state.write('period', null);
    expect(count).toBe(3);
  });

  it('year-only state rejects other modes from URL and external writes, preserving the applied year', (): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15));
    const years: FilterDeclaration[] = [
      {
        id: 'year',
        type: 'timeRange',
        display: 'period',
        periodModes: ['year'],
        precision: 'date',
        required: true,
        default: { mode: 'year' },
      },
    ];
    const state = createFilterState(initialFilterValues(years), years);
    let count = 0;
    let value: unknown;
    state.subscribe((values): void => {
      count++;
      value = values.get('year');
    });
    expect(value).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
    for (const selection of [
      { mode: 'month', value: '2025-01' },
      { mode: 'quarter', value: '2025-Q1' },
      { mode: 'last12Months' },
      { mode: 'year', value: '2027' },
    ] as const) {
      state.write('year', { type: 'timeRange', ...resolvePeriodSelection(selection, new Date()) });
    }
    expect(count).toBe(1);
    for (const raw of ['month:2025-01', 'quarter:2025-Q1', 'last12Months', 'year:2027']) {
      expect(parseFilterSearch(`year=${raw}`, years).size).toBe(0);
      state.fromURL(`year=${raw}`, years);
    }
    expect(value).toMatchObject({ selection: { mode: 'year', value: '2026' } });
    state.fromURL('year=year:2024', years);
    expect(value).toMatchObject({
      from: '2024-01-01',
      to: '2024-12-31',
      selection: { mode: 'year', value: '2024' },
    });
    expect(state.toURL()).toBe('year=year%3A2024');
  });
});

describe('ioc-period-default', (): void => {
  interface PeriodFixture {
    schemaVersion: string;
    id: string;
    filters: Array<{ id: string; type: string; precision?: string }>;
    sections: Array<{ id: string; components: Array<{ id: string; type: string }> }>;
    dashboardToolbar?: { variant: 'compact' };
    dataSources: {
      'quarter-query': {
        source: {
          type: 'query';
          initial?: {
            capturedAt: string;
            rows: Array<{ 区域: string; Tokens消耗量: number }>;
            totalCount: number;
          };
        };
      };
    };
  }

  function periodFixture(legacy = false): PeriodFixture {
    const input = structuredClone(periodPage);
    const header = input.sections[0].components[0];
    const quarter = requiredFixture(
      input.sections.find((item): boolean => item.id === 'quarter-query-section'),
      'quarter-query-section',
    );
    const period = requiredFixture(
      input.filters.find((item): boolean => item.id === 'qtr-statistics-period'),
      'qtr-statistics-period',
    );
    const dataSource = input.dataSources['quarter-query'];
    if (dataSource.source.type !== 'query') {
      throw new Error('Expected a quarterly query');
    }
    Object.assign(header.props, { filterIds: ['qtr-statistics-period'] });
    if (legacy) {
      Object.assign(period, { precision: 'month' });
    }
    return {
      ...input,
      filters: [period],
      dataSources: {
        'quarter-query': {
          ...dataSource,
          source: { ...dataSource.source, type: dataSource.source.type },
        },
      },
      sections: [
        { ...quarter, components: legacy ? quarter.components : [header, ...quarter.components] },
      ],
      ...(legacy ? { dashboardToolbar: { variant: 'compact' } } : {}),
    };
  }

  it.each(['iocHeader', 'legacy-toolbar'])(
    'rejects old execution bootstraps for %s even when the saved source and selected quarter still match',
    async (header): Promise<void> => {
      const input = periodFixture(header === 'legacy-toolbar');
      const parsed = parsePage(input);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const page = parsed.page;
      const now = new Date(2026, 9, 15);
      const values = initialFilterValues(requiredFixture(page.filters, 'filter declarations'), now);
      const execution = {
        filters: values,
        snapshots: new Map<string, DataSnapshot>([
          [
            'quarter-query',
            { status: 'ready', rows: [{ region: '旧月度数据', amount: 3 }], totalCount: 1 },
          ],
        ]),
        sourceKeys: new Map([
          ['quarter-query', executionSourceKey(page.dataSources['quarter-query'])],
        ]),
      };
      const calls: EffectiveQuery[] = [];
      const stream = orchestrate(
        page,
        {
          async fetchData(query): Promise<FixtureBatch<{ region: string; amount: number }>> {
            calls.push(query);
            return { rows: [{ region: '新季度数据', amount: 30 }], totalCount: 1 };
          },
        },
        createFilterState(values, page.filters),
        undefined,
        execution,
        { now },
      );
      let snapshot: DataSnapshot | undefined;
      const stop = stream.subscribe(
        (snapshots): DataSnapshot | undefined => (snapshot = snapshots.get('quarter-query')),
      );
      try {
        expect(snapshot).toEqual({ status: 'loading' });
        await vi.waitFor((): void =>
          expect(snapshot).toMatchObject({
            status: 'ready',
            rows: [{ region: '新季度数据', amount: 30 }],
          }),
        );
        expect(calls).toHaveLength(1);
        expect(calls[0].filterValues).toEqual([
          { target: 'time', period: 'quarter', value: { from: '2026-Q3', to: '2026-Q3' } },
        ]);
      } finally {
        stop();
      }
    },
  );

  it('reports an unsupported quarter without falling back to months or old rows', async (): Promise<void> => {
    const input = periodFixture(true);
    input.dataSources['quarter-query'].source.initial = {
      capturedAt: '2026-09-30T00:00:00Z',
      rows: [{ 区域: '旧月度数据', Tokens消耗量: 3 }],
      totalCount: 1,
    };
    const parsed = parsePage(input);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const calls: EffectiveQuery[] = [];
    const stream = orchestrate(
      page,
      {
        async fetchData(query): Promise<never> {
          calls.push(query);
          throw Object.assign(Error('Synthetic unsupported quarter'), {
            code: 'DQE_QUERY_REJECTED',
          });
        },
      },
      createFilterState(
        initialFilterValues(
          requiredFixture(page.filters, 'filter declarations'),
          new Date(2026, 9, 15),
        ),
        page.filters,
      ),
    );
    let snapshot: DataSnapshot | undefined;
    const stop = stream.subscribe((values): DataSnapshot | undefined => (snapshot = values.get('quarter-query')));
    try {
      await vi.waitFor((): void =>
        expect(snapshot).toMatchObject({ status: 'error', error: { code: 'DQE_QUERY_REJECTED' } }),
      );
      expect(calls).toHaveLength(1);
      expect(calls[0].filterValues).toEqual([
        { target: 'time', period: 'quarter', value: { from: '2026-Q3', to: '2026-Q3' } },
      ]);
      expect(snapshot).not.toHaveProperty('rows');
    } finally {
      stop();
    }
  });
});
