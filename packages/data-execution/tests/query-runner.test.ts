import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import type { DataSnapshot, EffectiveQuery } from '@metriccanvas/page/internal';
import { createQueryRunner } from '../src/query-runner';
import type {
  DataGatewayResult,
  DataGateway,
  ColumnCandidateProgress,
  ColumnCandidatesPage,
} from '../src/ports';
import { deferred, fixtureValue } from './fixtures/required';
const query = (id = 1): EffectiveQuery => ({
  language: 'dqe',
  body: { dsl_list: [{ id }] },
  fieldMappings: {},
  filterValues: [],
});
it('dispatches all fifteen independent foreground reads without waiting for a slot by default', async (): Promise<void> => {
  const calls: Array<{ resolve: (result: { rows: []; totalCount: 0 }) => void }> = [];
  const runner = createQueryRunner({
    gateway: {
      fetchData(): Promise<DataGatewayResult> {
        return new Promise((resolve): number => calls.push({ resolve }));
      },
    },
  });
  try {
    const work = Array.from(
      { length: 15 },
      (_, id): Promise<DataSnapshot> => runner.run(query(id), {}, 'session'),
    );
    expect(calls).toHaveLength(15);
    calls[14].resolve({ rows: [], totalCount: 0 });
    expect(await work[14]).toMatchObject({ status: 'empty' });
    for (const call of calls) {
      call.resolve({ rows: [], totalCount: 0 });
    }
    await Promise.all(work);
  } finally {
    runner.dispose();
  }
});
it('shares identical requests; cancellation detaches one consumer and aborts only the last', async (): Promise<void> => {
  const calls: Array<{
    signal?: AbortSignal;
    resolve: (result: { rows: []; totalCount: 0 }) => void;
  }> = [];
  const runner = createQueryRunner({
    gateway: {
      fetchData(_q, _d, signal): Promise<DataGatewayResult> {
        return new Promise((resolve): number => calls.push({ signal, resolve }));
      },
    },
  });
  const a = new AbortController();
  const b = new AbortController();
  const first = runner.run(query(), {}, 'session', a.signal);
  const second = runner.run(query(), {}, 'session', b.signal);
  expect(calls).toHaveLength(1);
  a.abort();
  expect((await first).status).toBe('error');
  expect(calls[0].signal?.aborted).toBe(false);
  calls[0].resolve({ rows: [], totalCount: 0 });
  expect((await second).status).toBe('empty');
  await runner.run(query(), {}, 'session');
  expect(calls).toHaveLength(1);
  const fresh = runner.run(query(), {}, 'fresh', b.signal);
  expect(calls).toHaveLength(2);
  b.abort();
  expect(calls[1].signal?.aborted).toBe(true);
  expect((await fresh).status).toBe('error');
  runner.dispose();
});
it('keeps a shared slot until the last cancellation and ignores late completion after same-key retry', async (): Promise<void> => {
  const old = deferred<DataGatewayResult>();
  const next = deferred<DataGatewayResult>();
  const fetchData = vi
    .fn<DataGateway['fetchData']>()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(next.promise)
    .mockResolvedValue({ rows: [], totalCount: 0 });
  const runner = createQueryRunner({ maxConcurrent: 1, gateway: { fetchData } });
  const a = new AbortController();
  const b = new AbortController();
  try {
    const first = runner.run(query(), {}, 'shared', a.signal);
    const last = runner.run(query(), {}, 'shared', b.signal);
    a.abort();
    expect(await first).toMatchObject({ status: 'error', error: { code: 'DQE_CANCELLED' } });
    expect(fetchData.mock.calls[0][2]?.aborted).toBe(false);
    b.abort();
    expect(await last).toMatchObject({ status: 'error', error: { code: 'DQE_CANCELLED' } });
    expect(fetchData.mock.calls[0][2]?.aborted).toBe(true);
    const retry = runner.run(query(), {}, 'shared');
    const queued = runner.run(query(2), {}, 'shared');
    expect(fetchData).toHaveBeenCalledTimes(2);
    old.resolve({ rows: [{ value: 'late' }], totalCount: 1 });
    await setImmediate();
    const joined = runner.run(query(), {}, 'shared');
    expect(fetchData).toHaveBeenCalledTimes(2);
    expect(fetchData.mock.calls[1][2]?.aborted).toBe(false);
    next.resolve({ rows: [{ value: 'current' }], totalCount: 1 });
    expect(await retry).toMatchObject({ status: 'ready', rows: [{ value: 'current' }] });
    expect(await joined).toEqual(await retry);
    expect(await queued).toMatchObject({ status: 'empty' });
    expect(fetchData).toHaveBeenCalledTimes(3);
  } finally {
    runner.dispose();
    old.resolve({ rows: [] });
    next.resolve({ rows: [] });
  }
});

it('drains a cancelled batch before scheduling the next live background read', async (): Promise<void> => {
  const old = deferred<DataGatewayResult>();
  const fetchData = vi
    .fn<DataGateway['fetchData']>()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValue({ rows: [], totalCount: 0 });
  const runner = createQueryRunner({ maxConcurrent: 1, gateway: { fetchData } });
  const batch = new AbortController();
  try {
    const work = Array.from(
      { length: 9 },
      (_, id): Promise<DataSnapshot> => runner.run(query(id), {}, 'batch', batch.signal),
    );
    const background = runner.run(query(10), {}, 'batch', undefined, true);
    expect(fetchData).toHaveBeenCalledTimes(1);
    batch.abort();
    for (const result of await Promise.all(work)) {
      expect(result).toMatchObject({ status: 'error', error: { code: 'DQE_CANCELLED' } });
    }
    expect(fetchData).toHaveBeenCalledTimes(2);
    expect(fetchData.mock.calls[1][0].body.dsl_list).toEqual([{ id: 10 }]);
    expect(await background).toMatchObject({ status: 'empty' });
  } finally {
    runner.dispose();
    old.resolve({ rows: [] });
  }
});

it('shares the foreground slot with a same-key read started by a preempted gateway abort listener', async (): Promise<void> => {
  const old = deferred<DataGatewayResult>();
  const fetchData = vi.fn<DataGateway['fetchData']>();
  const runner = createQueryRunner({ maxConcurrent: 1, gateway: { fetchData } });
  let nested: Promise<DataSnapshot> | undefined;
  fetchData
    .mockImplementationOnce((_query, _diagnostics, signal): Promise<DataGatewayResult> => {
      fixtureValue(signal).addEventListener(
        'abort',
        (): void => {
          nested = runner.run(query(2), {}, 'scope');
        },
        { once: true },
      );
      return old.promise;
    })
    .mockResolvedValue({ rows: [], totalCount: 0 });
  try {
    const preload = runner.run(query(1), {}, 'scope', undefined, true);
    const foreground = runner.run(query(2), {}, 'scope');
    const queued = runner.run(query(3), {}, 'scope');
    expect(await preload).toMatchObject({ status: 'error', error: { code: 'DQE_CANCELLED' } });
    await setImmediate();
    expect(fetchData.mock.calls.map(([current]): unknown => current.body.dsl_list[0].id)).toEqual([
      1, 2, 3,
    ]);
    expect(await fixtureValue(nested)).toEqual(await foreground);
    expect(await queued).toMatchObject({ status: 'empty' });
  } finally {
    runner.dispose();
    old.resolve({ rows: [] });
  }
});

it('honors a foreground cancellation triggered synchronously by preemption', async (): Promise<void> => {
  const caller = new AbortController();
  const old = deferred<DataGatewayResult>();
  const fetchData = vi.fn<DataGateway['fetchData']>()
    .mockImplementationOnce((_query, _diagnostics, signal): Promise<DataGatewayResult> => {
      fixtureValue(signal).addEventListener('abort', (): void => caller.abort(), { once: true });
      return old.promise;
    })
    .mockResolvedValue({ rows: [], totalCount: 0 });
  const runner = createQueryRunner({ maxConcurrent: 1, gateway: { fetchData } });
  try {
    const preload = runner.run(query(1), {}, 'scope', undefined, true);
    const foreground = runner.run(query(2), {}, 'scope', caller.signal);
    const cancelled = { status: 'error', error: { code: 'DQE_CANCELLED' } };
    expect(await preload).toMatchObject(cancelled);
    expect(await foreground).toMatchObject(cancelled);
    expect(fetchData).toHaveBeenCalledTimes(1);
    expect(await runner.run(query(2), {}, 'scope')).toMatchObject({ status: 'empty' });
    expect(fetchData).toHaveBeenCalledTimes(2);
  } finally {
    runner.dispose();
    old.resolve({ rows: [] });
  }
});

it('caps global concurrency and removes cancelled queued consumers', async (): Promise<void> => {
  const calls: Array<{ resolve: (result: { rows: []; totalCount: 0 }) => void }> = [];
  const runner = createQueryRunner({
    maxConcurrent: 5,
    gateway: {
      fetchData(): Promise<DataGatewayResult> {
        return new Promise((resolve): number => calls.push({ resolve }));
      },
    },
  });
  const queued = new AbortController();
  const work = Array.from(
    { length: 7 },
    (_, id): Promise<DataSnapshot> =>
      runner.run(query(id), {}, 'session', id === 5 ? queued.signal : undefined),
  );
  expect(calls).toHaveLength(5);
  queued.abort();
  expect((await work[5]).status).toBe('error');
  calls[0].resolve({ rows: [], totalCount: 0 });
  await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  expect(calls).toHaveLength(6);
  runner.dispose();
  await Promise.all(work);
});

it('normalizes typed dimension sets for request identity without changing ordered query semantics', async (): Promise<void> => {
  let calls = 0;
  let resolve: (value: { rows: []; totalCount: 0 }) => void = (): void => {};
  const runner = createQueryRunner({
    gateway: {
      fetchData(): Promise<DataGatewayResult> {
        calls++;
        return new Promise<DataGatewayResult>((done): typeof done => (resolve = done));
      },
    },
  });
  const first = {
    ...query(),
    filterValues: [{ target: 'dimension' as const, queryField: 'code', values: ['B', 'A'] }],
  };
  const second = {
    ...query(),
    filterValues: [{ target: 'dimension' as const, queryField: 'code', values: ['A', 'B'] }],
  };
  const a = runner.run(first, {}, 'session');
  const b = runner.run(second, {}, 'session');
  expect(calls).toBe(1);
  resolve({ rows: [], totalCount: 0 });
  await Promise.all([a, b]);
  runner.dispose();
});

it('replays candidate progress to a late consumer, detaches cancelled observers and caches only the final page', async (): Promise<void> => {
  const candidate = {
    query: query(),
    field: 'name',
    queryField: 'name',
    search: '',
    offset: 0,
    limit: 1,
  };
  let publish: ColumnCandidateProgress | undefined;
  let finish!: (page: ColumnCandidatesPage) => void;
  const fetchColumnCandidates = vi.fn<NonNullable<DataGateway['fetchColumnCandidates']>>(
    (
      _request,
      _diagnostics,
      _signal,
      progress?: ColumnCandidateProgress,
    ): Promise<ColumnCandidatesPage> => {
      publish = progress;
      return new Promise<ColumnCandidatesPage>((resolve): void => {
        finish = resolve;
      });
    },
  );
  const runner = createQueryRunner({
    gateway: {
      async fetchData(): Promise<{ rows: never[] }> {
        return { rows: [] };
      },
      fetchColumnCandidates,
    },
  });
  const controller = new AbortController();
  const early = vi.fn();
  const late = vi.fn();
  const initial = runner.runCandidates(candidate, {}, 'scope', controller.signal, {
    background: true,
    onProgress: early,
  });
  const cancelled = expect(initial).rejects.toMatchObject({ code: 'DQE_CANCELLED' });
  const a = { value: 'A', label: 'A' };
  const b = { value: 'B', label: 'B' };
  fixtureValue(publish)([b]);
  const joined = runner.runCandidates(candidate, {}, 'scope', undefined, {
    background: false,
    onProgress: late,
  });
  expect(late).toHaveBeenLastCalledWith([b]);
  controller.abort();
  await cancelled;
  fixtureValue(publish)([b, a]);
  expect(early).toHaveBeenCalledTimes(1);
  expect(late).toHaveBeenLastCalledWith([b, a]);
  const result = { kind: 'values' as const, candidates: [a], totalCount: 2 };
  finish(result);
  expect(await joined).toEqual(result);
  const cached = vi.fn();
  expect(
    await runner.runCandidates(candidate, {}, 'scope', undefined, {
      background: false,
      onProgress: cached,
    }),
  ).toEqual(result);
  expect(cached).not.toHaveBeenCalled();
  expect(fetchColumnCandidates).toHaveBeenCalledTimes(1);
  runner.dispose();
});
