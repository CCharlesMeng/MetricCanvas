import { describe, expect, it } from 'vitest';
import { createFilterState, type FilterValues } from '../src/filter-state';
import { cascadeContext, cascadeConstraints } from '../../runtime-ui/src/filters/cascade';
import type { FilterDeclaration } from '@metriccanvas/page/internal';
import type { DimensionValuesResult, RuntimeDataGateway } from '../src/ports';
import {
  type DimensionValuesSnapshot,
  createDimensionValuesLoader,
  candidateScopeKey,
  dimensionValuesSnapshot,
  type DimensionValuesSnapshots,
} from '../src/dimension-values';
import { requiredFixture } from './required-fixture';

interface Deferred {
  resolve: (result: DimensionValuesResult) => void;
  reject: (cause: unknown) => void;
}

interface CandidateCall {
  dimension: string;
  signal?: AbortSignal;
  deferred: Deferred;
}

/** 可手动控制结算时机的候选值网关桩,记录每次调用的取消信号。 */
function deferredGateway(): { gateway: RuntimeDataGateway; calls: CandidateCall[] } {
  const calls: CandidateCall[] = [];
  const gateway: RuntimeDataGateway = {
    async fetchData(): Promise<never> {
      throw new Error('候选值测试不应执行主查询');
    },
    fetchDimensionValues(dimension, options): Promise<DimensionValuesResult> {
      return new Promise<DimensionValuesResult>((resolve, reject): void => {
        calls.push({
          dimension,
          ...(options?.signal ? { signal: options.signal } : {}),
          deferred: { resolve, reject },
        });
      });
    },
  };
  return { gateway, calls };
}

function track(loader: ReturnType<typeof createDimensionValuesLoader>): ((dimension: string) => DimensionValuesSnapshot) {
  let current: DimensionValuesSnapshots = new Map();
  loader.subscribe((next): void => {
    current = next;
  });
  return (dimension: string): DimensionValuesSnapshot => dimensionValuesSnapshot(current, dimension);
}

async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

it('keeps only the active context snapshot and reloads evicted candidates on revisit', async (): Promise<void> => {
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  let snapshots: DimensionValuesSnapshots = new Map();
  loader.subscribe((next): void => {
    snapshots = next;
  });

  for (let index = 0; index < 33; index++) {
    const context = String(index);
    loader.load('region', undefined, { filterId: 'region', context });
    calls[index].deferred.resolve({
      kind: 'values',
      candidates: [{ value: context, label: context }],
    });
    await settled();
  }

  expect([...snapshots.keys()]).toEqual([
    candidateScopeKey('region', 'region'),
    candidateScopeKey('region', 'region', undefined, '32'),
  ]);
  loader.load('region', undefined, { filterId: 'region', context: '1' });
  expect(calls).toHaveLength(33);
  expect(snapshots.get(candidateScopeKey('region', 'region'))).toMatchObject({
    status: 'ready',
    candidates: [{ value: '1' }],
  });
  loader.load('region', undefined, { filterId: 'region', context: '0' });
  expect(calls).toHaveLength(34);
  loader.dispose();
});

describe('筛选候选值加载器', (): void => {
  it('未请求的维度为 idle,请求后经 loading 进入 ready,候选为空进入 empty', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshotOf = track(loader);

    expect(snapshotOf('区域')).toEqual({ status: 'idle' });

    loader.load('区域');
    loader.load('模型');
    expect(snapshotOf('区域')).toEqual({ status: 'loading' });

    calls[0].deferred.resolve({
      kind: 'values',
      candidates: [
        { value: 'east', label: '华东' },
        { value: 'south', label: '华南' },
      ],
    });
    calls[1].deferred.resolve({ kind: 'values', candidates: [] });
    await settled();

    expect(snapshotOf('区域')).toEqual({
      status: 'ready',
      candidates: [
        { value: 'east', label: '华东' },
        { value: 'south', label: '华南' },
      ],
    });
    expect(snapshotOf('模型')).toEqual({ status: 'empty' });
  });

  it('数据网关未声明候选值能力时维度直接不可用,不发起请求', (): void => {
    const loader = createDimensionValuesLoader({
      async fetchData(): Promise<{ rows: never[] }> {
        return { rows: [] };
      },
    });
    const snapshotOf = track(loader);

    loader.load('区域');

    expect(snapshotOf('区域')).toEqual({ status: 'unavailable' });
  });

  it('端口回答不可用时如实进入 unavailable,不伪装成 empty', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshotOf = track(loader);

    loader.load('未知维度');
    calls[0].deferred.resolve({ kind: 'unavailable' });
    await settled();

    expect(snapshotOf('未知维度')).toEqual({ status: 'unavailable' });
  });

  it('失败保留结构化查询错误分类,未携带分类兜底 UNKNOWN', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshotOf = track(loader);

    loader.load('区域');
    loader.load('模型');
    calls[0].deferred.reject(
      Object.assign(new Error('需要登录后才能执行查询(401)'), {
        code: 'DQE_AUTH_REQUIRED',
      }),
    );
    calls[1].deferred.reject(new Error('自定义网关的普通异常'));
    await settled();

    expect(snapshotOf('区域')).toEqual({
      status: 'error',
      error: { code: 'DQE_AUTH_REQUIRED', message: '需要登录后才能执行查询(401)' },
    });
    expect(snapshotOf('模型')).toEqual({
      status: 'error',
      error: { code: 'UNKNOWN', message: '自定义网关的普通异常' },
    });
  });

  it('同一维度按会话幂等:重复 load 不重复请求', (): void => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);

    loader.load('区域');
    loader.load('区域');

    expect(calls).toHaveLength(1);
  });

  it('dispose 取消在途请求,过期结果不覆盖已发布状态', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshotOf = track(loader);

    loader.load('区域');
    expect(calls[0].signal?.aborted).toBe(false);

    loader.dispose();
    expect(calls[0].signal?.aborted).toBe(true);

    // 上游无视取消、迟到返回:结果必须被丢弃,状态停在取消时刻。
    calls[0].deferred.resolve({
      kind: 'values',
      candidates: [{ value: 'late', label: '迟到值' }],
    });
    await settled();
    expect(snapshotOf('区域')).toEqual({ status: 'loading' });

    // dispose 后不再接受新的加载。
    loader.load('模型');
    expect(calls).toHaveLength(1);
    expect(snapshotOf('模型')).toEqual({ status: 'idle' });
  });

  it('订阅方回调异常被隔离,其他订阅方继续接收状态', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    loader.subscribe((): never => {
      throw new Error('订阅方异常');
    });
    const snapshotOf = track(loader);

    loader.load('区域');
    calls[0].deferred.resolve({
      kind: 'values',
      candidates: [{ value: 'east', label: '华东' }],
    });
    await settled();

    expect(snapshotOf('区域')).toEqual({
      status: 'ready',
      candidates: [{ value: 'east', label: '华东' }],
    });
  });
});

describe('candidate request identity', (): void => {
  it('rejects old success and old failure after reload, without deleting the active request', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    loader.load('x');
    loader.reload('x');
    calls[0].deferred.resolve({ kind: 'values', candidates: [{ value: 'old', label: 'old' }] });
    await settled();
    expect(snapshot('x')).toEqual({ status: 'loading' });
    loader.reload('x');
    calls[1].deferred.reject(new Error('old failure'));
    await settled();
    expect(snapshot('x')).toEqual({ status: 'loading' });
    calls[2].deferred.resolve({ kind: 'values', candidates: [{ value: 'new', label: 'new' }] });
    await settled();
    expect(snapshot('x')).toMatchObject({ status: 'ready', candidates: [{ value: 'new' }] });
    loader.dispose();
  });
  it('isolates same dimensions by filter and level and canonicalizes complete constraints', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    loader.load('x', { a: ['2', '1', '1'] }, { filterId: 'one', level: 'l1' });
    loader.load('x', { a: ['1', '2'] }, { filterId: 'one', level: 'l1' });
    loader.load('x', { a: ['1'] }, { filterId: 'two', level: 'l1' });
    loader.load('x', { a: ['1'] }, { filterId: 'one', level: 'l2' });
    expect(calls).toHaveLength(3);
    calls[0].deferred.resolve({ kind: 'values', candidates: [{ value: 'a', label: 'A' }] });
    calls[1].deferred.resolve({ kind: 'values', candidates: [] });
    await settled();
    expect(snapshot(candidateScopeKey('one', 'x', 'l1'))).toMatchObject({ status: 'ready' });
    expect(snapshot(candidateScopeKey('two', 'x', 'l1'))).toMatchObject({ status: 'empty' });
    expect(snapshot(candidateScopeKey('one', 'x', 'l2'))).toMatchObject({ status: 'loading' });
    loader.dispose();
  });
});

it('ancestor draft cannot reuse an old ready grandchild while sibling candidates reload', async (): Promise<void> => {
  const declarations: FilterDeclaration[] = [
    { id: 'a', type: 'dimension', dimension: 'region' },
    { id: 'b', type: 'dimension', dimension: 'department', dependsOn: 'a' },
    { id: 'c', type: 'dimension', dimension: 'office', dependsOn: 'b' },
  ];
  const value = (
    dimension: string,
    selected: string,
  ): { type: 'dimension'; dimension: string; values: string[] } => ({
    type: 'dimension' as const,
    dimension,
    values: [selected],
  });
  const state = createFilterState(
    new Map([
      ['a', value('region', 'old')],
      ['b', value('department', 'same')],
      ['c', value('office', 'same')],
    ]),
    declarations,
    new Map(),
    { candidates: true },
  );
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  let values: FilterValues = new Map();
  let ready = false;
  const gates: string[][] = [];
  const load = (): void => {
    for (const declaration of declarations) {
      if (declaration.type === 'dimension') {
        loader.load(declaration.dimension, cascadeConstraints(declaration, declarations, values), {
          filterId: declaration.id,
          context: cascadeContext(declaration, declarations, values),
        });
      }
    }
  };
  state.subscribe((): number => gates.push([...state.blocked()]));
  state.subscribe((next): void => {
    const changed = values !== next;
    values = next;
    if (ready && changed) {
      load();
    }
  });
  loader.subscribe((next): void => {
    for (const declaration of declarations) {
      if (declaration.type === 'dimension') {
        const receipt = next.get(
          candidateScopeKey(
            declaration.id,
            declaration.dimension,
            undefined,
            cascadeContext(declaration, declarations, values),
          ),
        );
        if (receipt && receipt.status !== 'idle') {
          state.candidate(
            declaration.id,
            receipt.status,
            receipt.status === 'ready'
              ? receipt.candidates.map((item): string => item.value)
              : undefined,
          );
        }
      }
    }
  });
  ready = true;
  load();
  for (const call of calls) {
    call.deferred.resolve({
      kind: 'values',
      candidates: [
        { value: call.dimension === 'region' ? 'old' : 'same', label: 'candidate' },
        { value: 'new', label: 'new' },
      ],
    });
  }
  await settled();
  expect([...state.blocked()]).toEqual([]);
  gates.length = 0;
  state.writeMany([
    ['a', value('region', 'new')],
    ['b', value('department', 'same')],
    ['c', value('office', 'same')],
  ]);
  expect(gates.length).toBeGreaterThan(0);
  expect(gates.every((gate): boolean => gate.includes('c'))).toBe(true);
  expect(state.blocked().has('c')).toBe(true);
  const pending = calls.slice(3);
  expect(pending.map((call): string => call.dimension).sort()).toEqual(['department', 'office']);
  requiredFixture(
    pending.find((call): boolean => call.dimension === 'department'),
    'department request',
  ).deferred.resolve({ kind: 'values', candidates: [{ value: 'same', label: 'same' }] });
  await settled();
  expect(state.blocked().has('c')).toBe(true);
  requiredFixture(
    pending.find((call): boolean => call.dimension === 'office'),
    'office request',
  ).deferred.resolve({ kind: 'values', candidates: [{ value: 'same', label: 'same' }] });
  await settled();
  expect([...state.blocked()]).toEqual([]);
  gates.length = 0;
  state.commit({
    type: 'restore',
    values: new Map([
      ['a', value('region', 'third')],
      ['b', value('department', 'same')],
      ['c', value('office', 'same')],
    ]),
  });
  expect(gates.every((gate): boolean => gate.includes('c'))).toBe(true);
  expect(state.blocked().has('c')).toBe(true);
  loader.dispose();
});

for (const late of ['success', 'failure'] as const) {
  it(
    `unavailable invalidates pending candidate ${late} and forces a fresh recovery`,
    async (): Promise<void> => {
      const { gateway, calls } = deferredGateway();
      const loader = createDimensionValuesLoader(gateway);
      const snapshotOf = track(loader);
      const scope = { filterId: 'months', context: 'fact-ready' };
      const slot = candidateScopeKey('months', 'month');
      loader.load('month', undefined, scope);
      loader.unavailable('month', { ...scope, context: 'fact-loading' });
      expect(calls[0].signal?.aborted).toBe(true);
      if (late === 'success') {
        calls[0].deferred.resolve({
          kind: 'values',
          candidates: [{ value: 'old', label: 'old' }],
        });
      } else {
        calls[0].deferred.reject(Error('late'));
      }
      await settled();
      expect(snapshotOf(slot)).toEqual({ status: 'unavailable' });
      loader.load('month', undefined, scope);
      expect(calls).toHaveLength(2);
      calls[1].deferred.resolve({ kind: 'values', candidates: [{ value: 'new', label: 'new' }] });
      await settled();
      expect(snapshotOf(slot)).toEqual({
        status: 'ready',
        candidates: [{ value: 'new', label: 'new' }],
      });
      loader.dispose();
    },
  );
}
it('isolates consumer identities and discards both success and error from a canceled generation', async (): Promise<void> => {
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  let snapshots: DimensionValuesSnapshots = new Map();
  loader.subscribe((next): DimensionValuesSnapshots => (snapshots = next));
  loader.load('region', { parent: ['a'] }, 'first');
  loader.load('region', { parent: ['b'] }, 'second');
  loader.reload('region', { parent: ['c'] }, 'first');
  calls[0].deferred.resolve({ kind: 'values', candidates: [{ value: 'stale', label: 'stale' }] });
  await settled();
  expect(dimensionValuesSnapshot(snapshots, 'region', 'first').status).toBe('loading');
  calls[1].deferred.resolve({ kind: 'values', candidates: [{ value: 'b', label: 'b' }] });
  calls[2].deferred.resolve({ kind: 'values', candidates: [{ value: 'c', label: 'c' }] });
  await settled();
  expect(dimensionValuesSnapshot(snapshots, 'region', 'first')).toEqual({
    status: 'ready',
    candidates: [{ value: 'c', label: 'c' }],
  });
  expect(dimensionValuesSnapshot(snapshots, 'region', 'second')).toEqual({
    status: 'ready',
    candidates: [{ value: 'b', label: 'b' }],
  });
  loader.dispose();
});
it('reload ignores an older response even when its adapter ignores cancellation', async (): Promise<void> => {
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  const snapshotOf = track(loader);
  loader.load('区域');
  loader.reload('区域', { 上游: ['新范围'] });
  calls[0].deferred.resolve({ kind: 'values', candidates: [{ value: 'old', label: '旧范围' }] });
  await settled();
  expect(snapshotOf('区域').status).toBe('loading');
  calls[1].deferred.resolve({ kind: 'values', candidates: [{ value: 'new', label: '新范围' }] });
  await settled();
  expect(snapshotOf('区域')).toMatchObject({
    status: 'ready',
    candidates: [{ value: 'new', label: '新范围' }],
  });
  loader.dispose();
});

it('silently drops external abort/DQE_CANCELLED without caching error and allows subsequent reload', async (): Promise<void> => {
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  const snapshotOf = track(loader);
  loader.load('区域');
  calls[0].deferred.reject(new Error('signal is aborted without reason'));
  await settled();
  expect(snapshotOf('区域').status).not.toBe('error');
  loader.load('区域');
  expect(calls).toHaveLength(2);
  calls[1].deferred.resolve({ kind: 'values', candidates: [{ value: 'east', label: '华东' }] });
  await settled();
  expect(snapshotOf('区域')).toEqual({
    status: 'ready',
    candidates: [{ value: 'east', label: '华东' }],
  });
  loader.dispose();
});

describe('候选请求取消期间的同步重入', (): void => {
  it.each(['B', 'C'])(
    '中止回调强制重读 %s 时，外层请求让出同一槽位',
    async (parent): Promise<void> => {
      const { gateway, calls } = deferredGateway();
      const loader = createDimensionValuesLoader(gateway);
      const snapshot = track(loader);
      const latest = { parent: [parent] };
      loader.load('child', { parent: ['A'] });
      calls[0].signal?.addEventListener('abort', (): void => loader.reload('child', latest));
      loader.load('child', { parent: ['B'] });

      expect(calls).toHaveLength(2);
      calls[1].deferred.resolve({ kind: 'values', candidates: [{ value: parent, label: parent }] });
      calls[0].deferred.reject(new Error('迟到的旧范围错误'));
      await settled();
      loader.load('child', latest);
      expect(calls).toHaveLength(2);
      expect(snapshot('child')).toEqual({
        status: 'ready',
        candidates: [{ value: parent, label: parent }],
      });
      loader.dispose();
    },
  );

  it('中止回调销毁会话后不再启动新请求', (): void => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    loader.load('region');
    calls[0].signal?.addEventListener('abort', (): void => loader.dispose());
    loader.reload('region');
    expect(calls).toHaveLength(1);
  });

  it('广播 loading 期间销毁会话时不再调用网关', (): void => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    loader.subscribe((next): void => {
      if (next.get('region')?.status === 'loading') {
        loader.dispose();
      }
    });
    loader.load('region');
    expect(calls).toHaveLength(0);
  });

  it('上游失效触发的同步恢复可发布失败并再次重试', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    const scope = { filterId: 'scope' };
    const slot = candidateScopeKey(scope.filterId, 'region');
    loader.load('region', undefined, scope);
    calls[0].signal?.addEventListener('abort', (): void => loader.load('region', undefined, scope));
    loader.unavailable('region', scope);
    expect(snapshot(slot)).toEqual({ status: 'loading' });
    calls[1].deferred.reject(new Error('新请求失败'));
    await settled();
    expect(snapshot(slot)).toEqual({
      status: 'error',
      error: { code: 'UNKNOWN', message: '新请求失败' },
    });
    loader.reload('region', undefined, scope);
    calls[2].deferred.resolve({ kind: 'values', candidates: [] });
    await settled();
    expect(snapshot(slot)).toEqual({ status: 'empty' });
    loader.dispose();
  });

  it('重读时同步失效阻止新请求和过期回执', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    const scope = { filterId: 'scope' };
    loader.load('region', undefined, scope);
    calls[0].signal?.addEventListener('abort', (): void => loader.unavailable('region', scope));
    loader.reload('region', undefined, scope);
    calls[0].deferred.resolve({ kind: 'values', candidates: [] });
    await settled();
    expect(snapshot(candidateScopeKey(scope.filterId, 'region'))).toEqual({
      status: 'unavailable',
    });
    expect(calls).toHaveLength(1);
    loader.dispose();
  });
});

it('候选订阅方同步标记不可用后，其他订阅方不再收到过时的加载状态', (): void => {
  const { gateway, calls } = deferredGateway();
  const loader = createDimensionValuesLoader(gateway);
  const scope = { filterId: 'scope' };
  const slot = candidateScopeKey(scope.filterId, 'region');
  loader.subscribe((next): void => {
    if (next.get(slot)?.status === 'loading') {
      loader.unavailable('region', scope);
    }
  });
  const snapshot = track(loader);
  loader.load('region', undefined, scope);
  expect(snapshot(slot)).toEqual({ status: 'unavailable' });
  expect(calls).toHaveLength(0);
  loader.dispose();
});

describe('普通维度候选回执的运行时边界', (): void => {
  it.each([
    { candidates: undefined },
    { candidates: {} },
    { candidates: [null] },
    { candidates: [{}] },
    { candidates: [{ value: 42, label: 'private-label' }] },
    { candidates: [{ value: 'private-code', label: 3 }] },
    { candidates: [{ value: 'private-code', label: 'private-label', parentValue: false }] },
  ])('拒绝损坏的回执并允许重读 $candidates', async ({ candidates }): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    loader.load('region');
    const receipt: unknown = { kind: 'values', candidates };
    calls[0].deferred.resolve(receipt as DimensionValuesResult);
    await settled();
    expect(snapshot('region')).toEqual({
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '候选回执形状无效' },
    });
    loader.reload('region');
    calls[1].deferred.resolve({ kind: 'values', candidates: [] });
    await settled();
    expect(snapshot('region')).toEqual({ status: 'empty' });
    loader.dispose();
  });

  it('保留空字符串、零值代码和父节点，同值候选更新标签但不换位', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    loader.load('region');
    const rows = [
      { value: '0', label: '旧标签' },
      { value: '', label: '' },
      { value: '0', label: '新标签' },
      { value: '1', label: '下级', parentValue: '0' },
    ];
    calls[0].deferred.resolve({ kind: 'values', candidates: rows });
    await settled();
    expect(snapshot('region')).toEqual({
      status: 'ready',
      candidates: [rows[2], rows[1], rows[3]],
    });
    loader.dispose();
  });

  it('切换约束和销毁后忽略迟到的非法回执', async (): Promise<void> => {
    const { gateway, calls } = deferredGateway();
    const loader = createDimensionValuesLoader(gateway);
    const snapshot = track(loader);
    const invalid: unknown = { kind: 'values', candidates: [null] };
    loader.load('region');
    loader.load('region', { parent: ['next'] });
    calls[1].deferred.resolve({ kind: 'values', candidates: [] });
    calls[0].deferred.resolve(invalid as DimensionValuesResult);
    await settled();
    expect(snapshot('region')).toEqual({ status: 'empty' });
    loader.reload('region');
    loader.dispose();
    calls[2].deferred.resolve(invalid as DimensionValuesResult);
    await settled();
    expect(snapshot('region')).toEqual({ status: 'loading' });
  });

  it('独立筛选候选仍按声明拒绝重复值', async (): Promise<void> => {
    const { gateway } = deferredGateway();
    const row = { value: '0', label: '零' };
    const loader = createDimensionValuesLoader({
      ...gateway,
      async fetchFilterCandidates(): Promise<DimensionValuesResult> {
        return { kind: 'values', candidates: [row, row] };
      },
    });
    const snapshot = track(loader);
    loader.loadFilter(
      {
        dimension: 'region',
        filterId: 'area',
        constraints: { dimensions: {}, times: {} },
      },
      'current',
    );
    await settled();
    expect(snapshot(candidateScopeKey('area', 'region'))).toEqual({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED', message: '候选结构不符合声明' },
    });
    loader.dispose();
  });
});
