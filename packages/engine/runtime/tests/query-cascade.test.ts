import { readFileSync } from 'node:fs';
import { applyComputation, resolveQueryResultInputs } from '@metriccanvas/data-execution/runtime';
import { type Page, parsePage } from '@metriccanvas/page';
import {
  type DataRow,
  type Component,
  type QueryResultBinding,
  type EffectiveQuery,
  type DataSnapshot,
  type Row,
} from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import { prepareExportSnapshots } from '../src/export-snapshots';
import { createFilterState, initialFilterValues } from '../src/filter-state';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type DataGateway, type DataGatewayResult } from '../src/ports';
import { requiredFixture } from './required-fixture';

interface QueryCall {
  id: string;
  query: EffectiveQuery;
  signal?: AbortSignal;
  resolve: (value: DataGatewayResult) => void;
  reject: (error: Error) => void;
}
interface QueryHarness {
  calls: QueryCall[];
  filters: ReturnType<typeof createFilterState>;
  stream: ReturnType<typeof orchestrate>;
  stop: () => void;
}

describe('query-cascade', (): void => {
  const base = 'project-efficiency-bottom5';
  const detail = `${base}-stages`;
  const fixture = (): Page => {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL('../../../page/fixtures/contract-valid/query-cascade-page.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  };
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  const projects = (id = 'A'): DataRow[] => [
    {
      'commerce-id': id,
      'customer-name': 'customer',
      'project-name': 'project',
      'decision-time': 0,
    },
  ];
  const stages = (id = 'A'): DataRow[] => [
    { 'commerce-id': id, 'stage-name': '代表处SDT', 'decision-time': 0, 'decision-count': 10 },
    { 'commerce-id': id, 'stage-name': '地区部SDT', 'decision-time': null, 'decision-count': 2 },
  ];
  function harness(page = fixture()): QueryHarness & { state: () => PageDataSnapshots } {
    const calls: QueryCall[] = [];
    const gateway: DataGateway = {
      fetchData(query, context, signal): Promise<DataGatewayResult> {
        return new Promise((resolve, reject): number =>
          calls.push({
            id: requiredFixture(context?.dataSourceIds?.[0], 'request source ID'),
            query,
            signal,
            resolve,
            reject,
          }),
        );
      },
    };
    const filters = createFilterState();
    let state: PageDataSnapshots = new Map();
    const stream = orchestrate(page, gateway, filters);
    const stop = stream.subscribe((next): PageDataSnapshots => (state = next));
    return {
      calls,
      filters,
      stream,
      stop,
      state: (): PageDataSnapshots => state,
    };
  }

  describe('query cascade execution', (): void => {
    it('exports available content after an upstream failure without running its dependent query', async (): Promise<void> => {
      const p = fixture();
      const calls: string[] = [];
      const result = await prepareExportSnapshots(
        p,
        {
          async fetchData(_query, context): Promise<never> {
            calls.push(requiredFixture(context?.dataSourceIds?.[0], 'request source ID'));
            throw Object.assign(new Error('unavailable'), { code: 'DQE_FORBIDDEN' });
          },
        },
        {
          queries: new Map(),
          filters: new Map(),
          signal: new AbortController().signal,
          currentYear: 2026,
          completeSources: [],
          options: { allowPartial: true },
        },
      );
      expect(calls).toEqual([base]);
      expect(result.get(base)?.status).toBe('error');
      expect(result.get(detail)?.status).toBe('error');
    });
    it('waits for raw rows, sends a set once, pivots two measures and preserves the main order', async (): Promise<void> => {
      const h = harness();
      expect(h.calls.map((c): string => c.id)).toEqual([base]);
      h.calls[0].resolve({ rows: [...projects('B'), ...projects('A')], totalCount: 99 });
      await flush();
      expect(h.calls.map((c): string => c.id)).toEqual([base, detail]);
      expect(h.calls[1].query.filterValues).toEqual([
        { target: 'dimension', queryField: '商务编号', values: ['A', 'B'] },
      ]);
      expect(h.state().get(base)?.status).toBe('loading');
      h.calls[1].resolve({ rows: [...stages('A'), ...stages('B')], totalCount: 4 });
      await flush();
      expect(h.state().get(base)).toMatchObject({
        status: 'ready',
        totalCount: 99,
        rows: [
          {
            'commerce-id': 'B',
            'rep-office-time': 0,
            'rep-office-count': 10,
            'region-time': null,
            'region-count': 2,
            'cloud-time': null,
          },
          { 'commerce-id': 'A', 'rep-office-count': 10 },
        ],
      });
      h.stop();
    });
    it('empty upstream does not execute an unfiltered detail request', async (): Promise<void> => {
      const h = harness();
      h.calls[0].resolve({ rows: [], totalCount: 0 });
      await flush();
      expect(h.calls).toHaveLength(1);
      expect(h.state().get(detail)?.status).toBe('empty');
      h.stop();
    });
    it.each([null, '', ' ', false, 42, NaN, Infinity])(
      'rejects invalid keys without submitting details: %s',
      async (value): Promise<void> => {
        const h = harness();
        h.calls[0].resolve({ rows: [{ ...projects()[0], 'commerce-id': value }], totalCount: 1 });
        await flush();
        expect(h.calls).toHaveLength(1);
        expect(h.state().get(detail)?.status).toBe('error');
        h.stop();
      },
    );
    it('propagates upstream failure without leaking rows or executing details', async (): Promise<void> => {
      const h = harness();
      h.calls[0].reject(new Error('SECRET_PROJECT'));
      await flush();
      expect(h.calls).toHaveLength(1);
      expect(h.state().get(detail)).toMatchObject({
        status: 'error',
        error: { code: 'UNKNOWN', message: '查询输入数据源失败' },
      });
      expect(JSON.stringify(h.state().get(detail))).not.toContain('SECRET_PROJECT');
      h.stop();
    });
    it('rejects a larger declared selection and never truncates its identifiers', async (): Promise<void> => {
      const h = harness();
      h.calls[0].resolve({
        rows: Array.from({ length: 6 }, (_, i): DataRow => projects(String(i))[0]),
        totalCount: 6,
      });
      await flush();
      expect(h.calls).toHaveLength(1);
      expect(h.state().get(detail)?.status).toBe('error');
      h.stop();
    });
    it('does not dispatch waiting detail queries after disposal', async (): Promise<void> => {
      const h = harness();
      h.stop();
      expect(h.calls[0].signal?.aborted).toBe(true);
      h.calls[0].resolve({ rows: projects(), totalCount: 1 });
      await flush();
      expect(h.calls).toHaveLength(1);
    });
    it('deduplicates typed keys without changing rows and detects maxValues overflow', (): void => {
      const p = fixture();
      const sources = new Map(Object.entries(p.dataSources));
      const raw = new Map([
        [
          base,
          {
            status: 'ready' as const,
            rows: [...projects('B'), ...projects('A'), ...projects('A')],
            totalCount: 3,
          },
        ],
      ]);
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources)).toEqual({
        status: 'ready',
        values: [{ target: 'dimension', queryField: '商务编号', values: ['A', 'B'] }],
      });
      const source = p.dataSources[detail].source;
      if (source.type !== 'query') {
        throw new Error('query');
      }
      requiredFixture(source.query.resultBindings, 'result bindings')[0].maxValues = 1;
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources).status).toBe('terminal');
    });
    it('resolves multiple inputs using AND, empty short-circuit and error precedence', (): void => {
      const p = fixture();
      p.dataSources.other = structuredClone(p.dataSources[base]);
      const source = p.dataSources[detail].source;
      if (source.type !== 'query') {
        throw new Error('query');
      }
      const bindings = requiredFixture(source.query.resultBindings, 'result bindings');
      bindings.push({
        ...bindings[0],
        source: 'other',
        queryField: 'other-id',
      });
      const sources = new Map(Object.entries(p.dataSources));
      const raw = new Map<string, import('@metriccanvas/page/internal').DataSnapshot>([
        [base, { status: 'ready', rows: projects(), totalCount: 1 }],
      ]);
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources)).toEqual({
        status: 'waiting',
      });
      raw.set('other', { status: 'ready', rows: projects('B'), totalCount: 1 });
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources)).toMatchObject({
        status: 'ready',
        values: [{ values: ['A'] }, { values: ['B'] }],
      });
      raw.set('other', { status: 'empty', totalCount: 0 });
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources)).toMatchObject({
        status: 'terminal',
        snapshot: { status: 'empty' },
      });
      raw.set(base, {
        status: 'error',
        error: { code: 'DQE_FIELD_MAPPING_ERROR', message: 'PRIVATE' },
      });
      expect(resolveQueryResultInputs(p.dataSources[detail], raw, sources)).toMatchObject({
        status: 'terminal',
        snapshot: {
          status: 'error',
          error: { code: 'DQE_FIELD_MAPPING_ERROR', message: '查询输入数据源失败' },
        },
      });
    });
    it('export cancellation prevents the dependent query even if main transport ignores abort', async (): Promise<void> => {
      const p = fixture();
      const h = harness();
      const queries = h.stream.captureQueries();
      h.stop();
      const controller = new AbortController();
      const ids: string[] = [];
      const gateway: DataGateway = {
        async fetchData(_query, context): Promise<{ rows: DataRow[]; totalCount: number }> {
          ids.push(requiredFixture(context?.dataSourceIds?.[0], 'request source ID'));
          controller.abort();
          return { rows: projects(), totalCount: 1 };
        },
      };
      await expect(
        prepareExportSnapshots(p, gateway, { queries, filters: new Map(), signal: controller.signal }),
      ).rejects.toThrow();
      expect(ids).toEqual([base]);
    });
    it.each(['ready', 'error'])(
      'invalidates downstream and discards an uncancellable old %s response',
      async (outcome): Promise<void> => {
        const p = fixture();
        p.filters = [{ id: 'period', type: 'dimension', dimension: 'period' }];
        const source = p.dataSources[base].source;
        if (source.type !== 'query') {
          throw new Error('query');
        }
        source.query.filterBindings = { period: { target: 'dimension', queryField: 'period' } };
        const h = harness(p);
        h.calls[0].resolve({ rows: projects('A'), totalCount: 1 });
        await flush();
        h.filters.write('period', { type: 'dimension', dimension: 'period', values: ['new'] });
        expect(h.calls[1].signal?.aborted).toBe(true);
        expect(h.state().get(detail)?.status).toBe('loading');
        h.calls[2].resolve({ rows: projects('B'), totalCount: 1 });
        await flush();
        expect(h.calls[3].query.filterValues).toEqual([
          { target: 'dimension', queryField: '商务编号', values: ['B'] },
        ]);
        if (outcome === 'ready') {
          h.calls[1].resolve({ rows: stages('A'), totalCount: 2 });
        } else {
          h.calls[1].reject(new Error('late failure'));
        }
        await flush();
        expect(h.state().get(base)?.status).toBe('loading');
        h.calls[3].resolve({ rows: stages('B'), totalCount: 2 });
        await flush();
        expect(h.state().get(base)).toMatchObject({
          status: 'ready',
          rows: [{ 'commerce-id': 'B', 'rep-office-count': 10 }],
        });
        h.stop();
      },
    );
    it('keeps shared details alive for an unaffected cascade consumer', async (): Promise<void> => {
      const p = fixture();
      const otherMain = `${base}-copy`;
      const otherDetail = `${detail}-copy`;
      p.dataSources[otherMain] = structuredClone(p.dataSources[base]);
      p.dataSources[otherDetail] = structuredClone(p.dataSources[detail]);
      const join = requiredFixture(
        p.dataSources[otherMain].compute,
        'p.dataSources[otherMain].compute',
      )[0];
      if (join.op !== 'joinAggregate') {
        throw new Error('join');
      }
      join.source = otherDetail;
      const q = p.dataSources[otherDetail].source;
      if (q.type !== 'query') {
        throw new Error('query');
      }
      requiredFixture(q.query.resultBindings, 'result bindings')[0].source = otherMain;
      const component = structuredClone(p.sections[0].components[0]);
      component.id = 'copy-table';
      component.data = { main: otherMain };
      p.sections[0].components.push(component);
      p.filters = [{ id: 'period', type: 'dimension', dimension: 'period' }];
      const main = p.dataSources[base].source;
      if (main.type !== 'query') {
        throw new Error('query');
      }
      main.query.filterBindings = { period: { target: 'dimension', queryField: 'period' } };
      const h = harness(p);
      expect(h.calls).toHaveLength(1);
      h.calls[0].resolve({ rows: projects('A'), totalCount: 1 });
      await flush();
      expect(h.calls).toHaveLength(2);
      h.filters.write('period', { type: 'dimension', dimension: 'period', values: ['new'] });
      expect(h.calls[1].signal?.aborted).toBe(false);
      h.calls[1].resolve({ rows: stages('A'), totalCount: 2 });
      await flush();
      expect(h.state().get(base)?.status).toBe('loading');
      expect(h.state().get(otherMain)).toMatchObject({
        status: 'ready',
        rows: [{ 'commerce-id': 'A', 'rep-office-count': 10 }],
      });
      h.calls[2].resolve({ rows: projects('B'), totalCount: 1 });
      await flush();
      h.calls[3].resolve({ rows: stages('B'), totalCount: 2 });
      await flush();
      expect(h.state().get(base)).toMatchObject({
        status: 'ready',
        rows: [{ 'commerce-id': 'B' }],
      });
      h.stop();
    });
    it('uses a new detail cache key when the period changes but identifiers stay the same', async (): Promise<void> => {
      const p = fixture();
      p.filters = [{ id: 'period', type: 'timeRange' }];
      for (const id of [base, detail]) {
        const source = p.dataSources[id].source;
        if (source.type === 'query') {
          source.query.filterBindings = { period: { target: 'time' } };
        }
      }
      const h = harness(p);
      h.calls[0].resolve({ rows: projects(), totalCount: 1 });
      await flush();
      h.calls[1].resolve({ rows: stages(), totalCount: 2 });
      await flush();
      h.filters.write('period', { type: 'timeRange', from: '2026-10-01', to: '2026-10-31' });
      h.calls[2].resolve({ rows: projects(), totalCount: 1 });
      await flush();
      expect(h.calls).toHaveLength(4);
      expect(h.calls[3].query).not.toEqual(h.calls[1].query);
      expect(h.calls[3].query.filterValues).toContainEqual({
        target: 'dimension',
        queryField: '商务编号',
        values: ['A'],
      });
      h.stop();
    });
    it('rejects duplicate stage rows but retains detail rows when only totalCount disagrees', async (): Promise<void> => {
      const p = fixture();
      expect((): DataRow[] =>
        applyComputation(p.dataSources[detail].compute ?? [], [...stages(), ...stages()]),
      ).toThrow('重复');
      const h = harness(p);
      h.calls[0].resolve({ rows: projects(), totalCount: 1 });
      await flush();
      h.calls[1].resolve({ rows: stages(), totalCount: 3 });
      await flush();
      expect(h.state().get(base)?.status).toBe('ready');
      h.stop();
    });
    it('uses supplied cascade initial without a proof envelope', (): void => {
      const p = fixture();
      for (const id of [base, detail]) {
        const source = p.dataSources[id].source;
        if (source.type === 'query') {
          source.initial = { capturedAt: '2026-09-30T00:00:00Z', rows: [], totalCount: 0 };
        }
      }
      const h = harness(p);
      expect(h.calls).toHaveLength(0);
      expect(h.state().get(base)?.status).toBe('empty');
      h.stop();
    });
    it('export binds its own fresh main rows and retains Top5 despite a larger total', async (): Promise<void> => {
      const p = fixture();
      const h = harness(p);
      const queries = h.stream.captureQueries();
      h.stop();
      const received: Array<{ id: string; query: EffectiveQuery }> = [];
      const gateway: DataGateway = {
        async fetchData(query, context): Promise<{ rows: DataRow[]; totalCount: number }> {
          const id = requiredFixture(context?.dataSourceIds?.[0], 'request source ID');
          received.push({ id, query });
          return id === base
            ? { rows: projects('FRESH'), totalCount: 99 }
            : { rows: stages('FRESH'), totalCount: 2 };
        },
      };
      const result = await prepareExportSnapshots(
        p,
        gateway,
        {
          queries,
          filters: new Map(),
          signal: new AbortController().signal,
        },
      );
      expect(received.map((c): string => c.id)).toEqual([base, detail]);
      expect(received[0].query.pagination).toBeUndefined();
      expect(received[1].query.filterValues).toEqual([
        { target: 'dimension', queryField: '商务编号', values: ['FRESH'] },
      ]);
      expect(result.get(base)).toMatchObject({
        status: 'ready',
        rows: [{ 'commerce-id': 'FRESH', 'rep-office-count': 10 }],
      });
    });
  });
});

describe('query-result-where', (): void => {
  function fixture(): Page {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/contract-valid/query-result-where-page.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  const project = (id: string, amount: number | null, status = '进行中'): DataRow => ({
    'project-id': id,
    status,
    amount,
    enabled: false,
    duration: 0,
    day: '2026-10-01',
    at: '2026-10-01T00:00:00Z',
  });
  const rows = (): DataRow[] => [
    project('HIGH', 2000000),
    project('LOW', 0),
    project('CLOSED', 3000000, '结束'),
  ];
  const flush = (): Promise<unknown> =>
    new Promise((finish): NodeJS.Timeout => setTimeout(finish, 0));
  function harness(page = fixture()): QueryHarness & { snapshots: () => PageDataSnapshots } {
    const calls: QueryCall[] = [];
    const gateway: DataGateway = {
      fetchData(query, context, signal): Promise<DataGatewayResult> {
        return new Promise((finish, reject): number =>
          calls.push({
            id: requiredFixture(context?.dataSourceIds?.[0], 'request source ID'),
            query,
            signal,
            resolve: finish,
            reject,
          }),
        );
      },
    };
    const filters = createFilterState();
    let snapshots: PageDataSnapshots = new Map();
    const stream = orchestrate(page, gateway, filters);
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    return {
      calls,
      filters,
      stream,
      stop,
      snapshots: (): PageDataSnapshots => snapshots,
    };
  }
  function binding(page: Page, id = 'details-high'): QueryResultBinding {
    const source = page.dataSources[id].source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    return requiredFixture(source.query.resultBindings, 'result bindings')[0];
  }
  function resolve(
    page: Page,
    input: DataRow[],
    totalCount = input.length,
  ): ReturnType<typeof resolveQueryResultInputs> {
    const raw = new Map<string, DataSnapshot>([
      ['projects', { status: 'ready', rows: input, totalCount }],
    ]);
    return resolveQueryResultInputs(
      page.dataSources['details-high'],
      raw,
      new Map(Object.entries(page.dataSources)),
    );
  }

  describe('filtered query inputs across consumers and export', (): void => {
    it('fetches A once, keeps all its rows and feeds B/C independent sets', async (): Promise<void> => {
      const h = harness();
      const input = rows();
      const before = structuredClone(input);
      expect(h.calls.map((c): string => c.id)).toEqual(['projects']);
      h.calls[0].resolve({ rows: input, totalCount: 3 });
      await flush();
      expect(h.calls.map((c): string => c.id)).toEqual(['projects', 'details-high', 'details-low']);
      expect(h.calls[1].query.filterValues).toEqual([
        { target: 'dimension', queryField: '项目编号', values: ['HIGH'] },
      ]);
      expect(h.calls[2].query.filterValues).toEqual([
        { target: 'dimension', queryField: '项目编号', values: ['LOW'] },
      ]);
      expect(h.snapshots().get('projects')).toEqual({
        status: 'ready',
        rows: before,
        totalCount: 3,
      });
      expect(input).toEqual(before);
      h.calls[1].resolve({ rows: [{ 'project-id': 'HIGH', score: 10 }], totalCount: 1 });
      h.calls[2].resolve({ rows: [{ 'project-id': 'LOW', score: 20 }], totalCount: 1 });
      await flush();
      expect(h.snapshots().get('details-high')?.status).toBe('ready');
      expect(h.snapshots().get('details-low')?.status).toBe('ready');
      h.stop();
    });
    it('skips a filtered-empty B while A remains visible and C executes', async (): Promise<void> => {
      const h = harness();
      h.calls[0].resolve({ rows: [project('LOW', 0)], totalCount: 1 });
      await flush();
      expect(h.calls.map((c): string => c.id)).toEqual(['projects', 'details-low']);
      expect(h.snapshots().get('projects')?.status).toBe('ready');
      expect(h.snapshots().get('details-high')).toEqual({ status: 'empty', totalCount: 0 });
      h.stop();
    });
    it('checks maxValues after filtering and deduplication, and preserves A on B overflow', async (): Promise<void> => {
      const p = fixture();
      binding(p).maxValues = 1;
      expect(
        resolve(p, [
          project('X', 2e6),
          project('X', 2e6),
          ...Array.from({ length: 5 }, (_, i): DataRow => project(String(i), 0)),
        ]),
      ).toEqual({
        status: 'ready',
        values: [{ target: 'dimension', queryField: '项目编号', values: ['X'] }],
      });
      const h = harness(p);
      const input = [project('X', 2e6), project('Y', 2e6), project('LOW', 0)];
      h.calls[0].resolve({ rows: input, totalCount: 3 });
      await flush();
      expect(h.calls.map((c): string => c.id)).toEqual(['projects', 'details-low']);
      expect(h.snapshots().get('details-high')?.status).toBe('error');
      expect(h.snapshots().get('projects')).toMatchObject({ status: 'ready', rows: input });
      h.stop();
    });
    it('only extracts selected keys, keeps invalid fields rejected and tolerates a mismatched total', (): void => {
      const p = fixture();
      expect(
        resolve(p, [{ ...project('X', 0), 'project-id': null }, project('HIGH', 2e6)]),
      ).toMatchObject({ status: 'ready', values: [{ values: ['HIGH'] }] });
      expect(resolve(p, [{ ...project('X', 2e6), 'project-id': null }])).toMatchObject({
        status: 'terminal',
        snapshot: { status: 'error' },
      });
      expect(resolve(p, [project('LOW', 0)], 2)).toMatchObject({
        status: 'terminal',
        snapshot: { status: 'empty' },
      });
      expect(resolve(p, [{ ...project('CLOSED', 0, '结束'), amount: 'SECRET' }])).toMatchObject({
        status: 'terminal',
        snapshot: { status: 'error', error: { message: '查询输入过滤字段缺失或类型不合法' } },
      });
    });
    it('invalidates consumers on A refresh and ignores old downstream success', async (): Promise<void> => {
      const p = fixture();
      p.filters = [{ id: 'period', type: 'dimension', dimension: 'period' }];
      const a = p.dataSources.projects.source;
      if (a.type !== 'query') {
        throw Error('query');
      }
      a.query.filterBindings = { period: { target: 'dimension', queryField: '期间' } };
      const h = harness(p);
      h.calls[0].resolve({ rows: rows(), totalCount: 3 });
      await flush();
      h.filters.write('period', { type: 'dimension', dimension: 'period', values: ['new'] });
      expect(h.calls[1].signal?.aborted).toBe(true);
      expect(h.snapshots().get('details-high')?.status).toBe('loading');
      h.calls[1].resolve({ rows: [{ 'project-id': 'OLD', score: 999 }], totalCount: 1 });
      h.calls[3].resolve({ rows: [project('NEW', 2e6)], totalCount: 1 });
      await flush();
      expect(h.calls[4].query.filterValues).toEqual([
        { target: 'dimension', queryField: '项目编号', values: ['NEW'] },
      ]);
      expect(h.snapshots().get('details-low')?.status).toBe('empty');
      h.calls[4].resolve({ rows: [{ 'project-id': 'NEW', score: 1 }], totalCount: 1 });
      await flush();
      expect(h.snapshots().get('details-high')).toMatchObject({
        status: 'ready',
        rows: [{ 'project-id': 'NEW', score: 1 }],
      });
      h.stop();
    });
    it('exports fresh A, applies the same per-consumer selection and keeps A complete', async (): Promise<void> => {
      const p = fixture();
      const h = harness(p);
      h.calls[0].resolve({ rows: rows(), totalCount: 3 });
      await flush();
      const queries = h.stream.captureQueries();
      h.stop();
      const received: Array<{ id: string; query: EffectiveQuery }> = [];
      const fresh = [
        project('FRESH-H', 2e6),
        project('FRESH-L', 0),
        project('CLOSED', 5e6, '结束'),
      ];
      const gateway: DataGateway = {
        async fetchData(query, context): Promise<{ rows: DataRow[]; totalCount: number }> {
          const id = requiredFixture(context?.dataSourceIds?.[0], 'request source ID');
          received.push({ id, query });
          if (id === 'projects') {
            return { rows: fresh, totalCount: 3 };
          }
          return {
            rows: [{ 'project-id': id === 'details-high' ? 'FRESH-H' : 'FRESH-L', score: 1 }],
            totalCount: 1,
          };
        },
      };
      const exported = await prepareExportSnapshots(
        p,
        gateway,
        {
          queries,
          filters: new Map(),
          signal: new AbortController().signal,
        },
      );
      expect(received.find((c): boolean => c.id === 'details-high')?.query.filterValues).toEqual([
        { target: 'dimension', queryField: '项目编号', values: ['FRESH-H'] },
      ]);
      expect(received.find((c): boolean => c.id === 'details-low')?.query.filterValues).toEqual([
        { target: 'dimension', queryField: '项目编号', values: ['FRESH-L'] },
      ]);
      expect(exported.get('projects')).toMatchObject({
        status: 'ready',
        rows: fresh,
        totalCount: 3,
      });
    });
  });

  function pagedFixture(): Page {
    const p = fixture();
    p.schemaVersion = '6.20';
    const source = p.dataSources.projects.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    delete source.resultScope;
    requiredFixture(source.query.body, 'query body').dsl_list[0].order = { offset: 0, limit: 2 };
    const table = p.sections
      .flatMap((section): Component[] => section.components)
      .find(
        (component): boolean => component.type === 'table' && component.data.main === 'projects',
      );
    if (table?.type !== 'table') {
      throw Error('table');
    }
    table.props.pagination = { mode: 'query' };
    return p;
  }

  function branchedQueryFixture(): Page {
    const p = pagedFixture();
    const prototype = p.dataSources['details-high'];
    const joined = structuredClone(prototype);
    const next = structuredClone(prototype);
    const unrelated = structuredClone(prototype);
    if (
      joined.source.type !== 'query' ||
      next.source.type !== 'query' ||
      unrelated.source.type !== 'query'
    ) {
      throw Error('query');
    }
    joined.source.query.resultBindings = [
      {
        source: 'details-high',
        field: 'project-id',
        target: 'dimension',
        queryField: '高额编号',
        maxValues: 500,
      },
      {
        source: 'details-low',
        field: 'project-id',
        target: 'dimension',
        queryField: '小额编号',
        maxValues: 500,
      },
    ];
    next.source.query.resultBindings = [
      {
        source: 'joined',
        field: 'project-id',
        target: 'dimension',
        queryField: '汇总编号',
        maxValues: 500,
      },
    ];
    delete unrelated.source.query.resultBindings;
    requiredFixture(unrelated.source.query.body, 'query body').dsl_list[0].order = {
      order_by_field: '独立',
      type: 'asc',
    };
    p.dataSources.joined = joined;
    p.dataSources.next = next;
    p.dataSources.unrelated = unrelated;
    const table = p.sections
      .flatMap((section): Component[] => section.components)
      .find(
        (component): component is Extract<typeof component, { type: 'table' }> =>
          component.type === 'table',
      );
    if (!table) {
      throw Error('table');
    }
    p.sections[0].components.push(
      { ...structuredClone(table), id: 'next-table', data: { main: 'next' } },
      { ...structuredClone(table), id: 'unrelated-table', data: { main: 'unrelated' } },
    );
    return p;
  }

  it('sort invalidation follows branches, waits for joined inputs, propagates further and preserves unrelated queries', async (): Promise<void> => {
    const h = harness(branchedQueryFixture());
    const call = (id: string): QueryCall =>
      requiredFixture(h.calls.filter((c): boolean => c.id === id).at(-1), `request ${id}`);
    call('unrelated').resolve({ rows: [{ 'project-id': 'STABLE', score: 1 }], totalCount: 1 });
    call('projects').resolve({ rows: [project('HIGH', 2e6), project('LOW', 0)], totalCount: 80 });
    await flush();
    call('details-high').resolve({ rows: [{ 'project-id': 'HIGH', score: 1 }], totalCount: 1 });
    await flush();
    expect(h.calls.some((c): boolean => c.id === 'joined')).toBe(false);
    call('details-low').resolve({ rows: [{ 'project-id': 'LOW', score: 1 }], totalCount: 1 });
    await flush();
    expect(call('joined').query.filterValues).toEqual([
      { target: 'dimension', queryField: '高额编号', values: ['HIGH'] },
      { target: 'dimension', queryField: '小额编号', values: ['LOW'] },
    ]);
    call('joined').resolve({ rows: [{ 'project-id': 'JOIN', score: 1 }], totalCount: 1 });
    await flush();
    const oldNext = call('next');
    h.stream.setQuerySort('projects', [{ field: 'duration', direction: 'desc' }]);
    expect(call('projects').query).toMatchObject({
      pagination: { offset: 0, limit: 2 },
      sort: [{ queryField: '时长', direction: 'desc' }],
    });
    expect(oldNext.signal?.aborted).toBe(true);
    for (const id of ['details-high', 'details-low', 'joined', 'next']) {
      expect(h.snapshots().get(id)?.status).toBe('loading');
    }
    expect(h.snapshots().get('unrelated')?.status).toBe('ready');
    expect(h.calls.filter((c): boolean => c.id === 'unrelated')).toHaveLength(1);
    oldNext.resolve({ rows: [{ 'project-id': 'STALE', score: 999 }], totalCount: 1 });
    await flush();
    expect(h.snapshots().get('next')?.status).toBe('loading');
    call('projects').resolve({
      rows: [project('NEW-H', 2e6), project('NEW-L', 0)],
      totalCount: 80,
    });
    await flush();
    call('details-low').resolve({ rows: [{ 'project-id': 'NEW-L', score: 1 }], totalCount: 1 });
    await flush();
    expect(h.calls.filter((c): boolean => c.id === 'joined')).toHaveLength(1);
    call('details-high').resolve({ rows: [{ 'project-id': 'NEW-H', score: 1 }], totalCount: 1 });
    await flush();
    call('joined').resolve({ rows: [{ 'project-id': 'NEW-JOIN', score: 1 }], totalCount: 1 });
    await flush();
    expect(call('next').query.filterValues).toEqual([
      { target: 'dimension', queryField: '汇总编号', values: ['NEW-JOIN'] },
    ]);
    call('next').resolve({ rows: [{ 'project-id': 'NEW-JOIN', score: 1 }], totalCount: 1 });
    await flush();
    expect(h.snapshots().get('next')).toMatchObject({
      status: 'ready',
      rows: [{ 'project-id': 'NEW-JOIN' }],
    });
    h.stop();
  });

  it('upstream sorting resets a paged downstream query and permits actual page sizes above the original declaration', async (): Promise<void> => {
    const p = pagedFixture();
    const source = p.dataSources['details-high'].source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    delete source.resultScope;
    requiredFixture(source.query.body, 'query body').dsl_list[0].order = { offset: 0, limit: 1 };
    const table = p.sections
      .flatMap((section): Component[] => section.components)
      .find(
        (component): boolean =>
          component.type === 'table' && component.data.main === 'details-high',
      );
    if (table?.type !== 'table') {
      throw Error('table');
    }
    table.props.pagination = { mode: 'query' };
    const h = harness(p);
    h.calls[0].resolve({ rows: [project('HIGH', 2e6)], totalCount: 80 });
    await flush();
    h.calls[1].resolve({ rows: [{ 'project-id': 'HIGH', score: 1 }], totalCount: 9 });
    await flush();
    h.stream.setQueryPage('details-high', 2);
    expect(h.calls[2].query.pagination).toEqual({ offset: 2, limit: 1 });
    h.calls[2].resolve({ rows: [{ 'project-id': 'HIGH', score: 2 }], totalCount: 9 });
    await flush();
    h.stream.setQueryPageSize('projects', 4);
    h.calls[3].resolve({
      rows: [project('A', 2e6), project('B', 2e6), project('C', 2e6), project('D', 2e6)],
      totalCount: 80,
    });
    await flush();
    expect(h.calls[4].query.pagination).toEqual({ offset: 0, limit: 1 });
    expect(h.calls[4].query.filterValues[0]).toMatchObject({ values: ['A', 'B', 'C', 'D'] });
    h.stop();
  });
  it('reuses downstream queries when a new upstream ordering produces the same selected field sets', async (): Promise<void> => {
    const h = harness(pagedFixture());
    const input = [project('HIGH', 2e6), project('LOW', 0)];
    h.calls[0].resolve({ rows: input, totalCount: 80 });
    await flush();
    h.calls[1].resolve({ rows: [{ 'project-id': 'HIGH', score: 1 }], totalCount: 1 });
    h.calls[2].resolve({ rows: [{ 'project-id': 'LOW', score: 1 }], totalCount: 1 });
    await flush();
    h.stream.setQuerySort('projects', [{ field: 'amount', direction: 'asc' }]);
    h.calls[3].resolve({ rows: [...input].reverse(), totalCount: 80 });
    await flush();
    expect(h.calls).toHaveLength(4);
    expect(h.snapshots().get('details-high')?.status).toBe('ready');
    expect(h.snapshots().get('details-low')?.status).toBe('ready');
    h.stop();
  });
});

describe('query-modes', (): void => {
  function isTrend(query: EffectiveQuery): boolean {
    const dims = query.body.dsl_list[0].output_dims;
    return Array.isArray(dims) && dims.length > 0;
  }

  it('switching the actual query branch cancels old requests and ignores late replies', async (): Promise<void> => {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          'pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw Error('page');
    }
    const qmodeSections = new Set(['intro', 'qmode-overview', 'qmode-details']);
    const page = {
      ...parsed.page,
      sections: parsed.page.sections.filter((section): boolean => qmodeSections.has(section.id)),
    };
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const calls: Array<{
      query: EffectiveQuery;
      signal?: AbortSignal;
      resolve: (value: { rows: Row[]; totalCount: number }) => void;
    }> = [];
    const gateway: DataGateway = {
      fetchData(query, _diagnostics, signal): Promise<DataGatewayResult> {
        return new Promise((resolve): number => calls.push({ query, signal, resolve }));
      },
    };
    const snapshots: PageDataSnapshots[] = [];
    const unsubscribe = orchestrate(page, gateway, filters).subscribe((value): number =>
      snapshots.push(value),
    );
    try {
      await vi.waitFor((): void => expect(calls).toHaveLength(2));
      filters.write('business', {
        type: 'dimension',
        dimension: 'business_mode',
        values: ['opportunities'],
      });
      await vi.waitFor((): void => expect(calls).toHaveLength(4));
      expect(calls.slice(0, 2).every((call): boolean | undefined => call.signal?.aborted)).toBe(
        true,
      );
      for (const call of calls.slice(2)) {
        call.resolve({
          rows: isTrend(call.query)
            ? [{ month: '2026-01', amount: 330000 }]
            : [{ amount: 2430000 }],
          totalCount: 1,
        });
      }
      await vi.waitFor((): void =>
        expect(snapshots.at(-1)?.get('amount-total')).toMatchObject({
          status: 'ready',
          rows: [{ amount: 2430000 }],
        }),
      );
      for (const call of calls.slice(0, 2)) {
        call.resolve({
          rows: isTrend(call.query) ? [{ month: '2026-01', amount: 110000 }] : [{ amount: 810000 }],
          totalCount: 1,
        });
      }
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(snapshots.at(-1)?.get('amount-total')).toMatchObject({
        status: 'ready',
        rows: [{ amount: 2430000 }],
      });
      expect(snapshots.at(-1)?.get('amount-trend')).toMatchObject({
        status: 'ready',
        rows: [{ month: '2026-01', amount: 330000 }],
      });
    } finally {
      unsubscribe();
    }
  });
});
