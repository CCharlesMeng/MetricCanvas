import { readFileSync } from 'node:fs';
import type { Page } from '@metriccanvas/page/internal';
import { describe, it, expect, vi } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import { createPageDataExecutor } from '../src/execute';
import { initialFilterValues } from '../src/query/filter-values';
import { createSourceProgram } from '../src/source-program/session';
import { composeEffectiveQuery } from '../src/query/effective-query';
import { createCandidateGatewaySession } from '../src/candidates/candidate-session';
import type { FilterCandidatesResult, RuntimeDataGateway } from '../src/ports';
import { candidateReader, fixtureValue, fixtureDocument } from './fixtures/required';

it('evicts the least recently used receipt before exceeding the candidate count budget', async (): Promise<void> => {
  const candidates = Array.from({ length: 5000 }, (_, index): { value: string; label: string } => ({
    value: String(index),
    label: String(index),
  }));
  const fetchFilterCandidates = vi.fn(
    async (): Promise<{ kind: 'values'; candidates: Array<{ value: string; label: string }> }> => ({
      kind: 'values' as const,
      candidates,
    }),
  );
  const session = createCandidateGatewaySession({
    fetchData: async (): Promise<{ rows: never[] }> => ({ rows: [] }),
    fetchFilterCandidates,
  });
  const loadCandidates = (dimension: string): Promise<FilterCandidatesResult> =>
    candidateReader(session.gateway)(
      { filterId: 'f', dimension, constraints: { dimensions: {}, times: {} } },
      { signal: new AbortController().signal },
    );

  for (const dimension of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await loadCandidates(dimension);
  }
  await loadCandidates('a');
  await loadCandidates('g');
  await loadCandidates('a');
  expect(fetchFilterCandidates).toHaveBeenCalledTimes(7);
  await loadCandidates('b');
  expect(fetchFilterCandidates).toHaveBeenCalledTimes(8);
  session.dispose();
});
const load = (kind: string): Page => {
  const result = parsePage(
    JSON.parse(
      readFileSync(
        fixtureValue(
          pageFilesById('packages/page/fixtures/compat/ioc-header-scenarios').get(
            `ioc-header-business-${kind}-demo`,
          ),
        ),
        'utf8',
      ),
    ),
  );
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
};
describe('B2 complete execution boundary', (): void => {
  it('all-unrestricted omits only the dynamic enum predicate and capture/read share it', async (): Promise<void> => {
    const page = load('options');
    const values = initialFilterValues(page.filters ?? []);
    const source = page.dataSources.bound;
    if (source.source.type !== 'query') {
      throw Error();
    }
    fixtureValue(source.source.query.body).dsl_list[0].filter = {
      dims: [{ dim_name: 'breakthrough', dim_value_list: ['STATIC'] }],
    };
    const query = composeEffectiveQuery(
      {
        page,
        dataSource: { ...source, source: { ...source.source, type: 'query' } },
        filters: page.filters,
      },
      values,
      0,
      [],
      {},
    );
    expect(
      query.filterValues.some(
        (v): boolean => v.target === 'dimension' && v.queryField === 'breakthrough',
      ),
    ).toBe(false);
    expect(values.get('breakthrough')).toMatchObject({ values: ['1', '0'] });
    expect(query.body.dsl_list[0].filter).toMatchObject({
      dims: [{ dim_name: 'breakthrough', dim_value_list: ['STATIC'] }],
    });
    const seen: EffectiveQuery[] = [];
    const program = createSourceProgram(page, {
      gateway: {
        async fetchData(effective): Promise<{ rows: never[]; totalCount: number }> {
          seen.push(effective);
          return { rows: [], totalCount: 0 };
        },
      },
    });
    const captured = program.captureQueries(values, new Map(), new Map());
    expect(captured.get('bound')?.filterValues).toEqual(query.filterValues);
    for await (const _ of program.read({
      roots: ['bound'],
      conditions: values,
      queries: captured,
    })) {
    }
    expect(seen).toHaveLength(1);
    expect(seen[0].filterValues).toEqual(query.filterValues);
    program.dispose();
  });
  it('required/enum validation also precedes raw seed and initial reuse', async (): Promise<void> => {
    const page = load('options');
    const conditions = initialFilterValues(page.filters ?? []);
    conditions.delete('kind');
    const fetchData = vi.fn(
      async (): Promise<{ rows: never[]; totalCount: number }> => ({ rows: [], totalCount: 0 }),
    );
    const program = createSourceProgram(page, { gateway: { fetchData } });
    expect(program.initialSnapshots({ roots: ['bound'], conditions }).get('bound')).toEqual({
      status: 'loading',
    });
    const updates = [];
    for await (const item of program.read({
      roots: ['bound'],
      conditions,
      seeds: new Map([['bound', { status: 'ready', rows: [{ scope: 'STALE', count: 1 }] }]]),
      useInitial: true,
    })) {
      updates.push(item);
    }
    expect(fetchData).not.toHaveBeenCalled();
    expect(updates.at(-1)?.snapshot).toMatchObject({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED' },
    });
    program.dispose();
  });
  it.each(['missing', 'denied', 'unconfigured', 'invalid'])(
    'blocks a dynamic root with %s candidates and still reads its independent source',
    async (kind): Promise<void> => {
      const page = load('tree');
      const conditions = initialFilterValues(page.filters ?? []);
      const queries: EffectiveQuery[] = [];
      const gateway: RuntimeDataGateway = {
        async fetchData(query): Promise<{ rows: never[]; totalCount: number }> {
          queries.push(query);
          return { rows: [], totalCount: 0 };
        },
      };
      if (kind !== 'missing') {
        gateway.fetchFilterCandidates = async (): Promise<
          | { kind: 'values'; candidates: Array<{ value: string; label: string }> }
          | { kind: 'denied' | 'unconfigured'; candidates?: undefined }
        > =>
          kind === 'invalid'
            ? { kind: 'values', candidates: [{ value: 'unauthorized', label: 'no' }] }
            : { kind: kind as 'denied' | 'unconfigured' };
      }
      const program = createSourceProgram(page, { gateway });
      expect(program.initialSnapshots({ roots: ['bound'], conditions }).get('bound')).toEqual({
        status: 'loading',
      });
      const updates = [];
      for await (const item of program.read({
        roots: ['bound', 'unbound'],
        conditions,
        seeds: new Map([['bound', { status: 'ready', rows: [{ scope: 'STALE', count: 1 }] }]]),
      })) {
        updates.push(item);
      }
      expect(updates.find((item): boolean => item.sourceId === 'bound')?.snapshot.status).toBe(
        'error',
      );
      expect(updates.find((item): boolean => item.sourceId === 'unbound')?.snapshot.status).toBe(
        'empty',
      );
      expect(queries).toHaveLength(1);
      expect(queries[0].filterValues).toEqual([]);
      program.dispose();
    },
  );
  it.each(['real', 'ghost'])(
    'checks legacy candidates for a selected dynamic ancestor: %s',
    async (value): Promise<void> => {
      const page = load('tree');
      fixtureValue(page.filters).push({
        id: 'ancestor',
        type: 'dimension',
        dimension: 'ancestor',
        default: [value],
      });
      const model = fixtureValue(page.filters).find((f): boolean => f.id === 'model');
      if (model?.type !== 'dimension') {
        throw Error();
      }
      fixtureValue(model.candidateContext).filterIds.push('ancestor');
      const fetchData = vi.fn(
        async (): Promise<{ rows: never[]; totalCount: number }> => ({ rows: [], totalCount: 0 }),
      );
      const fetchDimensionValues = vi.fn(
        async (): Promise<{
          kind: 'values';
          candidates: Array<{ value: string; label: string }>;
        }> => ({
          kind: 'values' as const,
          candidates: [{ value: 'real', label: 'Real' }],
        }),
      );
      const gateway: RuntimeDataGateway = {
        fetchData,
        fetchDimensionValues,
        async fetchFilterCandidates(
          request,
        ): Promise<
          | { kind: 'values'; candidates: Array<{ value: string; label: string; level: string }> }
          | { kind: 'values'; candidates: Array<{ value: string; label: string }> }
        > {
          return request.filterId === 'region'
            ? {
                kind: 'values',
                candidates: [{ value: 'same', label: 'Dept', level: 'department' }],
              }
            : {
                kind: 'values',
                candidates: [
                  { value: 'A', label: 'A' },
                  { value: 'B', label: 'B' },
                ],
              };
        },
      };
      const program = createSourceProgram(page, { gateway });
      const updates = [];
      for await (const item of program.read({
        roots: ['bound'],
        conditions: initialFilterValues(page.filters ?? []),
      })) {
        updates.push(item);
      }
      expect(fetchDimensionValues).toHaveBeenCalledTimes(1);
      expect(fetchData).toHaveBeenCalledTimes(value === 'real' ? 1 : 0);
      expect(updates.at(-1)?.snapshot.status).toBe(value === 'real' ? 'empty' : 'error');
      program.dispose();
    },
  );
  it('rejects a structural receipt with no effective candidates at the requested level', async (): Promise<void> => {
    const page = load('tree');
    const conditions = initialFilterValues(page.filters ?? []);
    conditions.set('region', {
      type: 'dimension',
      dimension: 'office',
      level: 'office',
      values: [],
    });
    const fetchData = vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] }));
    const program = createSourceProgram(page, {
      gateway: {
        fetchData,
        async fetchFilterCandidates(): Promise<{
          kind: 'values';
          candidates: Array<{ value: string; label: string; level: string }>;
        }> {
          return {
            kind: 'values',
            candidates: [{ value: 'same', label: 'Parent only', level: 'department' }],
          };
        },
      },
    });
    const updates = [];
    for await (const item of program.read({ roots: ['bound'], conditions })) {
      updates.push(item);
    }
    expect(fetchData).not.toHaveBeenCalled();
    expect(updates.at(-1)?.snapshot.status).toBe('error');
    program.dispose();
  });
  it.each(['real', 'ghost'])(
    'checks a new selection-only dynamic filter through the legacy port: %s',
    async (value): Promise<void> => {
      const page = load('options');
      const filter = fixtureValue(page.filters).find((f): boolean => f.id === 'kind');
      if (filter?.type !== 'dimension') {
        throw Error();
      }
      delete filter.options;
      filter.default = [value];
      const fetchData = vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] }));
      const fetchDimensionValues = vi.fn(
        async (): Promise<{
          kind: 'values';
          candidates: Array<{ value: string; label: string }>;
        }> => ({
          kind: 'values' as const,
          candidates: [{ value: 'real', label: 'Real' }],
        }),
      );
      const program = createSourceProgram(page, { gateway: { fetchData, fetchDimensionValues } });
      for await (const _ of program.read({
        roots: ['bound'],
        conditions: initialFilterValues(page.filters ?? []),
      })) {
      }
      expect(fetchDimensionValues).toHaveBeenCalledOnce();
      expect(fetchData).toHaveBeenCalledTimes(value === 'real' ? 1 : 0);
      program.dispose();
    },
  );
  it('a B2 page enum and an independent closed filter group share a query without requiring a candidate port', async (): Promise<void> => {
    const doc = fixtureDocument(
      readFileSync('pages/capabilities/chart/charts-presentation-and-series.json', 'utf8'),
    );
    fixtureValue(doc.filters).push({
      id: 'kind',
      type: 'dimension',
      dimension: 'kind',
      selection: { mode: 'single' },
      options: [{ value: 'A', label: 'A' }],
      default: ['A'],
    });
    const orders = doc.dataSources['orders-data'].source;
    if (orders.type !== 'query') {
      throw new Error('Expected orders query');
    }
    fixtureValue(orders.query.filterBindings).kind = {
      target: 'dimension',
      queryField: 'kind_code',
    };
    const parsed = parsePage(doc);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const fetchData = vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] }));
    const program = createSourceProgram(parsed.page, { gateway: { fetchData } });
    const updates = [];
    for await (const item of program.read({
      roots: ['orders-data'],
      conditions: initialFilterValues(parsed.page.filters ?? []),
    })) {
      updates.push(item);
    }
    expect(fetchData).toHaveBeenCalledOnce();
    expect(updates.at(-1)?.snapshot.status).toBe('empty');
    program.dispose();
  });
  it.each(['denied', 'network'])(
    'one-shot removes stale initial when B2 candidates are %s',
    async (kind): Promise<void> => {
      const page = fixtureDocument(
        readFileSync(
          'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-business-tree-demo.json',
          'utf8',
        ),
      );
      const bound = page.dataSources.bound.source;
      if (bound.type !== 'query') {
        throw new Error('Expected bound query');
      }
      bound.initial = {
        totalCount: 1,
        capturedAt: '2026-10-19T00:00:00Z',
        rows: [
          {
            ioc_header_scope: 'STALE',
            ioc_header_count: 1,
            department_code: null,
            office_code: null,
            model_code: null,
            legacy_path: null,
          },
        ],
      };
      const fetchData = vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] }));
      const result = await createPageDataExecutor({
        gateway: {
          fetchData,
          async fetchFilterCandidates(): Promise<{ kind: 'denied' }> {
            if (kind === 'network') {
              throw Object.assign(new Error('upstream private details'), {
                code: 'DQE_NETWORK_ERROR',
              });
            }
            return { kind: 'denied' };
          },
        },
      }).execute(page);
      expect(result.dataSources.bound.source).not.toHaveProperty('initial');
      expect(fetchData).toHaveBeenCalledOnce();
    },
  );
  it('an instance receipt session reuses complete UI receipts and a forced reload cannot resurrect an old response', async (): Promise<void> => {
    const calls: Array<(value: FilterCandidatesResult) => void> = [];
    const gateway: RuntimeDataGateway = {
      async fetchData(): Promise<{ rows: never[] }> {
        return { rows: [] };
      },
      fetchFilterCandidates: (): Promise<FilterCandidatesResult> =>
        new Promise((resolve): number => calls.push(resolve)),
    };
    const session = createCandidateGatewaySession(gateway);
    const request = { filterId: 'f', dimension: 'd', constraints: { dimensions: {}, times: {} } };
    const controller = new AbortController();
    const old = candidateReader(session.gateway)(request, { signal: controller.signal });
    await Promise.resolve();
    session.invalidate(request);
    const fresh = candidateReader(session.gateway)(request, {
      signal: new AbortController().signal,
    });
    await Promise.resolve();
    calls[1]({ kind: 'values', candidates: [{ value: 'new', label: 'new' }] });
    await fresh;
    calls[0]({ kind: 'values', candidates: [{ value: 'old', label: 'old' }] });
    await old;
    expect(
      await candidateReader(session.gateway)(request, {
        signal: new AbortController().signal,
      }),
    ).toMatchObject({ candidates: [{ value: 'new' }] });
    expect(calls).toHaveLength(2);
    const independent = createCandidateGatewaySession(gateway);
    const pending = candidateReader(independent.gateway)(request, {
      signal: new AbortController().signal,
    });
    await Promise.resolve();
    expect(calls).toHaveLength(3);
    calls[2]({ kind: 'values', candidates: [] });
    await pending;
    session.dispose();
    independent.dispose();
  });
});

it('shares an in-flight candidate read while cancelling consumers independently', async (): Promise<void> => {
  let resolve!: (
    result: Awaited<ReturnType<NonNullable<RuntimeDataGateway['fetchFilterCandidates']>>>,
  ) => void;
  const fetchFilterCandidates = vi.fn<NonNullable<RuntimeDataGateway['fetchFilterCandidates']>>(
    (): Promise<FilterCandidatesResult> =>
      new Promise((done): void => {
        resolve = done;
      }),
  );
  const session = createCandidateGatewaySession({
    fetchData: async (): Promise<{ rows: never[] }> => ({ rows: [] }),
    fetchFilterCandidates,
  });
  const first = new AbortController();
  const second = new AbortController();
  const request = {
    filterId: 'service',
    dimension: 'service',
    constraints: { times: {}, dimensions: {} },
  };
  const abandoned = candidateReader(session.gateway)(request, { signal: first.signal });
  const retained = candidateReader(session.gateway)(request, { signal: second.signal });
  await Promise.resolve();
  expect(fetchFilterCandidates).toHaveBeenCalledTimes(1);
  const firstResult = expect(abandoned).rejects.toMatchObject({ name: 'AbortError' });
  first.abort();
  const receipt = { kind: 'values', candidates: [{ value: 'A', label: 'A' }] } as const;
  resolve(structuredClone({ ...receipt, candidates: [...receipt.candidates] }));
  await firstResult;
  await expect(retained).resolves.toEqual(receipt);
  expect(fetchFilterCandidates).toHaveBeenCalledTimes(1);
  expect(fetchFilterCandidates.mock.calls[0][1].signal.aborted).toBe(false);
  session.dispose();
});

it('abandons a candidate flight when every consumer cancels and discards its late result', async (): Promise<void> => {
  type Fetch = NonNullable<RuntimeDataGateway['fetchFilterCandidates']>;
  const pending: Array<(result: Awaited<ReturnType<Fetch>>) => void> = [];
  const fetchFilterCandidates = vi.fn<Fetch>(
    (): Promise<FilterCandidatesResult> => new Promise((resolve): number => pending.push(resolve)),
  );
  const session = createCandidateGatewaySession({
    fetchData: async (): Promise<{ rows: never[] }> => ({ rows: [] }),
    fetchFilterCandidates,
  });
  const request = {
    filterId: 'service',
    dimension: 'service',
    constraints: { times: {}, dimensions: {} },
  };
  const controller = new AbortController();
  const old = candidateReader(session.gateway)(request, { signal: controller.signal });
  const cancelled = expect(old).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await cancelled;
  expect(fetchFilterCandidates.mock.calls[0][1].signal.aborted).toBe(true);

  const signal = new AbortController().signal;
  const fresh = candidateReader(session.gateway)(request, { signal });
  await Promise.resolve();
  const current = { kind: 'values' as const, candidates: [{ value: 'new', label: '新值' }] };
  pending[1](current);
  await expect(fresh).resolves.toEqual(current);
  pending[0]({ kind: 'values', candidates: [{ value: 'stale', label: '旧值' }] });
  await expect(candidateReader(session.gateway)(request, { signal })).resolves.toEqual(current);
  session.dispose();
});
