import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import {
  type DataRow,
  type DisplayInputsSnapshot,
  type DisplaySnapshot,
  type Page,
  type TimeFillOperator,
  setRowCellFallbacks,
  snapshotCellFallbacks,
} from '@metriccanvas/page/internal';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import { fixtureDocument, fixtureValue } from './fixtures/required';
import { parsePage } from '@metriccanvas/page';
import { applyComputation } from '../src/compute';
import { createSourceProgram } from '../src/source-program/session';
import { initialFilterValues } from '../src/query/filter-values';
import { filterCandidatesRequest } from '../src/candidates/filter-candidates';
import type { SourceUpdate } from '../src/runtime';
const load = (name = 'time-modes'): Page => {
  const p = parsePage(
    JSON.parse(
      readFileSync(
        fixtureValue(
          pageFilesById('packages/page/fixtures/compat/ioc-header-scenarios').get(
            `ioc-header-${name}-demo`,
          ),
        ),
        'utf8',
      ),
    ),
  );
  if (!p.ok) {
    throw Error(JSON.stringify(p.errors));
  }
  return p.page;
};
const facts: DisplayInputsSnapshot = {
  permissions: {},
  values: {},
  permissionRevision: 'u1',
  timeZone: 'Asia/Shanghai',
  periods: {
    sales: { status: 'ready', granularity: 'month', latest: '2026-10', latestComplete: '2026-09' },
  },
};
const collect = async (
  program: ReturnType<typeof createSourceProgram>,
  request: Parameters<ReturnType<typeof createSourceProgram>['read']>[0],
): Promise<SourceUpdate[]> => {
  const result = [];
  for await (const update of program.read(request)) {
    result.push(update);
  }
  return result;
};
describe('B4 execution boundaries', (): void => {
  it.each([
    ['day', '2026-10-01', '2026-10-07', 'day'],
    ['month', '2026-08', '2026-09', 'month'],
    ['isoWeek', '2026-10-05', '2026-10-11', 'week'],
  ])(
    'executes full static %s case and never reuses unproved seeds',
    async (mode, from, to, period): Promise<void> => {
      const page = load();
      const values = initialFilterValues(page.filters ?? []);
      values.set('period', {
        type: 'timeRange',
        mode: mode as 'day' | 'month' | 'isoWeek',
        from,
        to,
      });
      const fetchData = vi.fn(
        async (..._args: unknown[]): Promise<{ rows: never[]; totalCount: number }> => ({
          rows: [],
          totalCount: 0,
        }),
      );
      const program = createSourceProgram(page, { gateway: { fetchData } });
      expect(
        program.initialSnapshots({ roots: ['bound'], conditions: values }).get('bound'),
      ).toEqual({ status: 'loading' });
      await collect(program, {
        roots: ['bound'],
        conditions: values,
        seeds: new Map([['bound', { status: 'ready', rows: [] }]]),
        useInitial: true,
      });
      expect(fetchData).toHaveBeenCalledOnce();
      expect(fetchData.mock.calls[0][0]).toMatchObject({
        body: { dsl_list: [{ filter: { time: { period } } }] },
        filterValues: [{ target: 'time', value: { from, to } }],
      });
      program.dispose();
    },
  );
  it('rejects a captured query for another mode before executing', async (): Promise<void> => {
    const page = load();
    const values = initialFilterValues(page.filters ?? []);
    const fetchData = vi.fn(
      async (): Promise<{ rows: never[]; totalCount: number }> => ({ rows: [], totalCount: 0 }),
    );
    const program = createSourceProgram(page, { gateway: { fetchData } });
    const captured = program.captureQueries(values, new Map(), new Map());
    values.set('period', { type: 'timeRange', mode: 'month', from: '2026-08', to: '2026-09' });
    await expect(
      collect(program, { roots: ['bound'], conditions: values, queries: captured }),
    ).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED' });
    expect(fetchData).not.toHaveBeenCalled();
    program.dispose();
  });
  it.each(['loading', 'empty', 'unavailable', 'error', 'stale', 'over-max', 'missing-complete'])(
    'blocks %s facts before seeds while independent queries continue',
    async (kind): Promise<void> => {
      const page = load('availability');
      const snapshot = structuredClone(facts);
      const values = initialFilterValues(page.filters ?? [], new Date(2026, 9, 19), facts);
      if (['loading', 'empty', 'unavailable', 'error'].includes(kind)) {
        snapshot.periods = { sales: { status: kind as 'loading' } };
      }
      if (kind === 'stale') {
        snapshot.periods = {
          sales: { status: 'ready', granularity: 'month', latest: '2026-10', filterRevision: 2 },
        };
      }
      if (kind === 'over-max') {
        values.set('month', { type: 'timePoint', granularity: 'month', value: '2026-11' });
      }
      if (kind === 'missing-complete') {
        const f = fixtureValue(page.filters)[0];
        if (f.type === 'timePoint') {
          fixtureValue(f.availability).max = 'latestComplete';
        }
        snapshot.periods = { sales: { status: 'ready', granularity: 'month', latest: '2026-10' } };
      }
      const fetchData = vi.fn(
        async (): Promise<{ rows: never[]; totalCount: number }> => ({ rows: [], totalCount: 0 }),
      );
      const program = createSourceProgram(page, {
        gateway: { fetchData },
        displayInputs: (): DisplaySnapshot => snapshot,
        filterRevision: (): number => 1,
      });
      const result = await collect(program, {
        roots: ['bound', 'unbound'],
        conditions: values,
        seeds: new Map([['bound', { status: 'ready', rows: [] }]]),
      });
      expect(fetchData).toHaveBeenCalledOnce();
      expect(result.find((x): boolean => x.sourceId === 'bound')).toMatchObject({
        candidateRejected: true,
        snapshot: { status: 'error' },
      });
      program.dispose();
    },
  );
  it('uses calendar windows and mode/full upstream context without filling gaps', (): void => {
    const page = load('calendar-window');
    const values = initialFilterValues(page.filters ?? []);
    const filter = fixtureValue(page.filters?.find((f): boolean => f.id === 'months'));
    if (filter.type !== 'dimension') {
      throw Error();
    }
    const request = filterCandidatesRequest(filter, fixtureValue(page.filters), values, undefined, {
      displayInputs: facts,
      now: new Date(2026, 9, 19),
    });
    expect(request.calendarWindow).toEqual({
      granularity: 'month',
      from: '2025-11',
      to: '2026-10',
    });
    expect(request.factRevision).toContain('2026-10');
    const model = fixtureValue(page.filters?.find((f): boolean => f.id === 'model'));
    if (model.type !== 'dimension') {
      throw Error();
    }
    expect(
      filterCandidatesRequest(model, fixtureValue(page.filters), values).constraints,
    ).toMatchObject({
      dimensions: { ioc_b4_month: ['2026-01', '2026-03'] },
      times: { period: { mode: 'month', from: '2026-01', to: '2026-03' } },
    });
  });
  it('does not fall back to a legacy dimension port when calendarWindow alone requires V2', async (): Promise<void> => {
    const page = load('calendar-window');
    const fetchData = vi.fn(
      async (): Promise<{ rows: never[]; totalCount: number }> => ({ rows: [], totalCount: 0 }),
    );
    const fetchDimensionValues = vi.fn();
    const program = createSourceProgram(page, {
      gateway: { fetchData, fetchDimensionValues },
      displayInputs: (): DisplaySnapshot => facts,
    });
    const result = await collect(program, {
      roots: ['bound'],
      conditions: initialFilterValues(page.filters ?? []),
    });
    expect(result[0].candidateRejected).toBe(true);
    expect(fetchDimensionValues).not.toHaveBeenCalled();
    expect(fetchData).not.toHaveBeenCalled();
    program.dispose();
  });
});
it('rebuilds captured temporal predicates from frozen conditions and rejects invalid calendar ranges', async (): Promise<void> => {
  const page = load('time-presets');
  const values = initialFilterValues(page.filters ?? []);
  const fetchData = vi.fn(
    async (..._args: unknown[]): Promise<{ rows: never[]; totalCount: number }> => ({
      rows: [],
      totalCount: 0,
    }),
  );
  const program = createSourceProgram(page, { gateway: { fetchData } });
  const queries = program.captureQueries(values, new Map(), new Map());
  fixtureValue(queries.get('bound')).filterValues = [
    { target: 'time', value: { from: '2030-01-01', to: '2030-12-31' } },
  ];
  await collect(program, { roots: ['bound'], conditions: values, queries });
  expect(fetchData.mock.calls[0][0]).toMatchObject({
    filterValues: [{ target: 'time', value: { from: '2026-10-01', to: '2026-10-07' } }],
  });
  values.set('period', { type: 'timeRange', from: '2026-10-07', to: '2026-10-01' });
  const result = await collect(program, { roots: ['bound'], conditions: values, queries });
  expect(result[0].candidateRejected).toBe(true);
  expect(fetchData).toHaveBeenCalledOnce();
  program.dispose();
});
it('uses a frozen read/capture clock throughout effective compilation', async (): Promise<void> => {
  const page = load();
  const values = initialFilterValues(page.filters ?? []);
  const fetchData = vi.fn(
    async (..._args: unknown[]): Promise<{ rows: never[]; totalCount: number }> => ({
      rows: [],
      totalCount: 0,
    }),
  );
  values.set('period', { type: 'timeRange', mode: 'day', from: '2030-10-01', to: '2030-10-07' });
  const program = createSourceProgram(page, { gateway: { fetchData }, now: new Date(2030, 9, 19) });
  const queries = program.captureQueries(values, new Map(), new Map());
  await collect(program, { roots: ['bound'], conditions: values, queries });
  expect(fetchData).toHaveBeenCalledOnce();
  program.dispose();
});
it('one-shot execution writes fresh mode rows and removes old unproved rows after a failed read', async (): Promise<void> => {
  const { createPageDataExecutor } = await import('../src/execute');
  const raw = fixtureDocument(
    readFileSync(
      'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-time-modes-demo.json',
      'utf8',
    ),
  );
  const bound = raw.dataSources.bound.source;
  if (bound.type !== 'query') {
    throw Error('缺少查询数据源');
  }
  bound.initial = {
    capturedAt: '2026-10-19T00:00:00Z',
    rows: [{ ioc_header_scope: 'old', ioc_header_count: 9 }],
    totalCount: 1,
  };
  const result = await createPageDataExecutor({
    now: new Date(2026, 9, 19),
    gateway: {
      async fetchData(): Promise<{
        rows: Array<{ scope: string; count: number }>;
        totalCount: number;
      }> {
        return { rows: [{ scope: 'fresh', count: 1 }], totalCount: 1 };
      },
    },
  }).execute(raw);
  expect(result.dataSources.bound.source).toMatchObject({
    initial: { rows: [{ ioc_header_scope: 'fresh', ioc_header_count: 1 }], totalCount: 1 },
  });
  const failed = await createPageDataExecutor({
    now: new Date(2026, 9, 19),
    gateway: {
      async fetchData(): Promise<never> {
        throw Error('failed');
      },
    },
  }).execute(raw);
  expect('initial' in failed.dataSources.bound.source).toBe(false);
});

describe('timeFill calendar and group boundaries', (): void => {
  const calendar: TimeFillOperator = {
    op: 'timeFill',
    timeField: 'day',
    granularity: 'day',
    format: 'iso',
    range: { from: '2024-02-28', to: '2024-03-01' },
    measures: ['amount'],
  };

  it('keeps typed group identity, first-seen order and fallback evidence only on source dates', (): void => {
    const rows: DataRow[] = [
      { day: '2024-02-29', group: 0, amount: null },
      { day: '2024-02-28', group: '0', amount: 0 },
    ];
    const fallback = { amount: { raw: 'N/A', reason: 'TYPE_MISMATCH' } } as const;
    setRowCellFallbacks(rows[0], fallback);
    const result = applyComputation([{ ...calendar, groupBy: ['group'] }], rows);
    expect(result).toEqual([
      { day: '2024-02-28', group: 0, amount: null },
      rows[0],
      { day: '2024-03-01', group: 0, amount: null },
      rows[1],
      { day: '2024-02-29', group: '0', amount: null },
      { day: '2024-03-01', group: '0', amount: null },
    ]);
    expect(result[1]).not.toBe(rows[0]);
    expect(snapshotCellFallbacks(result)).toEqual({ cellFallbacks: { 1: fallback } });
  });

  it('rejects duplicate dates even outside the output range and checks dates before group keys', (): void => {
    const op = { ...calendar, groupBy: ['group'] };
    const earlier = { day: '2023-01-01', group: false };
    expect((): DataRow[] => applyComputation([op], [earlier, earlier])).toThrow('重复分组期间');
    expect((): DataRow[] => applyComputation([op], [{ day: '2023-02-29' }])).toThrow('非法日历日期');
    expect((): DataRow[] => applyComputation([op], [{ day: '2024-02-29' }])).toThrow('分组键缺失');
  });

  it('checks inclusive period and expanded row limits before allocating the output', (): void => {
    const op: TimeFillOperator = {
      ...calendar,
      granularity: 'month',
      range: { from: '2000-01', to: '2304-12' },
    };
    expect(applyComputation([op], [])).toHaveLength(3660);
    const longer = { ...op, range: { from: '2000-01', to: '2305-01' } };
    expect((): DataRow[] => applyComputation([longer], [])).toThrow('3660期');
    const rows = Array.from({ length: 28 }, (_, group): DataRow => ({ day: '2000-01', group }));
    expect((): DataRow[] => applyComputation([{ ...op, groupBy: ['group'] }], rows)).toThrow(
      '100000行',
    );
  });
});
