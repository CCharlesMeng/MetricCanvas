import { type PageDocument, supportedVersions } from '@metriccanvas/page';
import type { EffectiveQuery, FilterDeclaration } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeDataGateway } from '../../../runtime/src';
import type { RuntimeNavigation, RuntimeViewEvent } from '../../src/types';
import { createLifecycleHarness, validInlineDocument } from './harness';
import { type FixtureBatch, requiredFixture } from '../../../runtime/tests/required-fixture';

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (cause: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject): void => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** 让在途微任务与宏任务全部排空，仅用于“什么都没发生”的否定断言（均配有正向对照）。 */
async function drainTasks(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((done): NodeJS.Immediate => setImmediate(done));
  }
}

type GatewayResult = Awaited<ReturnType<RuntimeDataGateway['fetchData']>>;

const FINALIZATION_SOURCE = {
  nameField: '名称',
  dateField: '截止日期',
  body: {
    dsl_list: [
      { output_dims: ['名称', '截止日期'], output_metrics: [], filter: { dims: [], metrics: [] } },
    ] as [
      {
        output_dims: string[];
        output_metrics: string[];
        filter: { dims: never[]; metrics: never[] };
      },
    ],
  },
};

function isFinalizationQuery(query: EffectiveQuery): boolean {
  const dims = query.body.dsl_list[0]?.output_dims;
  return Array.isArray(dims) && dims.includes('名称');
}

function finalizationSessionDocument(id: string): PageDocument {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
    id,
    layout: 'dashboard',
    meta: { title: id },
    filters: [
      {
        id: 'mtime',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        label: '统计期间',
        required: true,
        default: { mode: 'month', finalizationName: '行权规范' },
      },
    ],
    dataSources: {
      sales: {
        fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['金额'],
                  filter: { time: { period: 'month', is_aggregate: false }, dims: [], metrics: [] },
                },
              ],
            },
            filterBindings: { mtime: { target: 'time' } },
          },
        },
      },
    },
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'tbl-1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
          },
        ],
      },
    ],
  };
}

interface RegionSessionInput {
  document: ReturnType<typeof regionQueryDocument>;
  dataGateway: RuntimeDataGateway;
  initialSearch: string;
  pageRevisionId: string;
  execution: undefined;
}

/** 区域筛选使用本地选项（不经候选门禁）；`remoteChannel` 追加一个走维度候选端口、不参与查询的筛选。 */
function regionQueryDocument(id: string, remoteChannel = false): PageDocument {
  const region: FilterDeclaration = {
    id: 'region',
    type: 'dimension',
    dimension: 'region',
    label: '区域',
    default: ['east'],
    options: [
      { value: 'east', label: '华东' },
      { value: 'west', label: '华西' },
    ],
  };
  const channel: FilterDeclaration = {
    id: 'channel',
    type: 'dimension',
    dimension: 'channel',
    label: '渠道',
  };
  return {
    ...validInlineDocument(),
    id,
    filters: remoteChannel ? [region, channel] : [region],
    dataSources: {
      sales: {
        fields: {
          amount: {
            type: 'number',
            role: 'measure',
            nullable: false,
            label: '金额',
            queryField: 'amount',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            filterBindings: { region: { target: 'dimension', queryField: 'region' } },
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['amount'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
    },
  };
}

function finalizationGateway(finalization: Promise<GatewayResult>): {
  gateway: {
    finalizationSource: typeof FINALIZATION_SOURCE;
    fetchData: (query: EffectiveQuery) => Promise<GatewayResult>;
  };
  dataQueries: EffectiveQuery[];
} {
  const dataQueries: EffectiveQuery[] = [];
  const gateway = {
    finalizationSource: FINALIZATION_SOURCE,
    async fetchData(query: EffectiveQuery): Promise<GatewayResult> {
      if (isFinalizationQuery(query)) {
        return finalization;
      }
      dataQueries.push(query);
      return { rows: [{ amount: 99 }], totalCount: 1 };
    },
  };
  return { gateway, dataQueries };
}

const filterChangeEvents = (
  events: readonly RuntimeViewEvent[],
): Array<Extract<RuntimeViewEvent, { type: 'filter-change' }>> =>
  events.filter(
    (e): e is Extract<RuntimeViewEvent, { type: 'filter-change' }> => e.type === 'filter-change',
  );

describe('surface/page-lifecycle filter session races and late receipts', (): void => {
  // 晚到回执 × 快速切页（两次 run()）：定稿日期回执晚于新会话到达时，旧会话不写地址、不发事件、不发查询。
  // 对照组同时冻结 S1/系统补值：当前会话的定稿补值写回地址（宿主参数保留）并发 filter-change（现状冻结，待规格确认）。
  it.each([
    { label: 'current session (control)', superseded: false },
    { label: 'session superseded by a second run()', superseded: true },
  ])('handles a late finalization receipt for $label', async ({ superseded }): Promise<void> => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const finalization = deferred<GatewayResult>();
    const { gateway, dataQueries } = finalizationGateway(finalization.promise);
    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
    await h.lifecycle.run({
      document: finalizationSessionDocument('late-page-a'),
      dataGateway: gateway,
      initialSearch: '?mtime=month:2026-12&assistantOpen=1',
      navigationAdapter: navigation,
      emit,
      pageRevisionId: 'rev-a',
    });
    expect(h.getState().preparingFilters).toEqual(['mtime']);
    if (superseded) {
      await h.lifecycle.run({
        document: validInlineDocument(),
        initialSearch: '',
        emit,
        pageRevisionId: 'rev-b',
      });
    }
    finalization.resolve({ rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 });

    if (!superseded) {
      await expect
        .poll((): boolean =>
          h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'late-page-a'),
        )
        .toBe(true);
      await expect.poll((): number => dataQueries.length).toBeGreaterThan(0);
      expect(replaceSearch.mock.calls).toEqual([
        [
          'assistantOpen=1&mtime=month%3A2026-11',
          { managedKeys: ['mtime', 'mtime.from', 'mtime.to'] },
        ],
      ]);
      expect(filterChangeEvents(h.events)).toEqual([
        {
          type: 'filter-change',
          search: 'assistantOpen=1&mtime=month%3A2026-11',
          filterRevision: 1,
        },
      ]);
      // 系统补值后的实际查询参数：查询携带定稿补值后的期间，而非地址里的越界月份。
      expect(dataQueries.at(-1)?.filterValues).toEqual([
        { target: 'time', period: 'month', value: { from: '2026-11', to: '2026-11' } },
      ]);
    } else {
      await drainTasks();
      expect(replaceSearch).not.toHaveBeenCalled();
      expect(filterChangeEvents(h.events)).toEqual([]);
      expect(h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'late-page-a')).toBe(
        false,
      );
      expect(dataQueries).toEqual([]);
      const pageState = h.getState().pageState;
      expect(pageState.phase === 'ready' && pageState.page.id).toBe('lifecycle-demo');
      expect(h.getState().filterValues.has('mtime')).toBe(false);
    }
    h.lifecycle.dispose();
  });

  // 快速切页：run() 在首个异步接缝前被第二次 run() 取代，旧页面既不发查询也不发事件。
  it('drops a run() superseded before its first await without querying or emitting for the old page', async (): Promise<void> => {
    const fetchData = vi.fn(
      async (): Promise<FixtureBatch<{ amount: number }>> => ({
        rows: [{ amount: 1 }],
        totalCount: 1,
      }),
    );
    const h = createLifecycleHarness();
    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
    const first = h.lifecycle.run({
      document: regionQueryDocument('superseded-page'),
      dataGateway: { fetchData },
      initialSearch: '',
      emit,
      pageRevisionId: 'rev-a',
    });
    const second = h.lifecycle.run({
      document: validInlineDocument(),
      initialSearch: '',
      emit,
      pageRevisionId: 'rev-b',
    });
    await Promise.all([first, second]);
    await expect
      .poll((): boolean =>
        h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'lifecycle-demo'),
      )
      .toBe(true);
    await drainTasks();
    expect(fetchData).not.toHaveBeenCalled();
    expect(h.events.some((e): boolean => 'pageId' in e && e.pageId === 'superseded-page')).toBe(
      false,
    );
    expect(filterChangeEvents(h.events)).toEqual([]);
    h.lifecycle.dispose();
  });

  // 连续直接调用 run()（未显式 dispose()）：第二次 run() 应立即清理并中止前一次会话的在途请求与订阅。
  it('aborts in-flight signals and flushes disposers when run() is invoked consecutively without dispose()', async (): Promise<void> => {
    const h = createLifecycleHarness();
    const data = deferred<GatewayResult>();
    const candidates = deferred<{
      kind: 'values';
      candidates: Array<{ value: string; label: string }>;
    }>();
    const signals: { data?: AbortSignal; candidates?: AbortSignal } = {};
    const gateway: RuntimeDataGateway = {
      fetchData: (_query, _diagnostics, signal): Promise<GatewayResult> => {
        signals.data = signal;
        return data.promise;
      },
      fetchDimensionValues: (_dimension, options): typeof candidates.promise => {
        signals.candidates = options?.signal;
        return candidates.promise;
      },
    };
    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
    await h.lifecycle.run({
      document: regionQueryDocument('first-run-page', true),
      dataGateway: gateway,
      initialSearch: '',
      emit,
      pageRevisionId: 'rev-1',
    });
    await expect
      .poll((): boolean => signals.data !== undefined && signals.candidates !== undefined)
      .toBe(true);
    expect(signals.data?.aborted).toBe(false);
    expect(signals.candidates?.aborted).toBe(false);

    await h.lifecycle.run({
      document: validInlineDocument(),
      initialSearch: '',
      emit,
      pageRevisionId: 'rev-2',
    });
    expect(signals.data?.aborted).toBe(true);
    expect(signals.candidates?.aborted).toBe(true);
    await expect
      .poll((): boolean =>
        h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'lifecycle-demo'),
      )
      .toBe(true);
    h.lifecycle.dispose();
  });

  // 定稿回执失败（含 DQE_CANCELLED）在数据执行层即被吸收为空定稿日期：不报 invalid，待定期间按当前日期回退并照常 ready。
  // 因此绑定层 attachFinalizationCompletion / failTimeInitialization 的 DQE_CANCELLED 静默分支无法经数据网关触达（现状冻结）。
  it.each(['DQE_CANCELLED', 'DQE_QUERY_REJECTED'])(
    'falls back silently when the finalization receipt is rejected with %s',
    async (code): Promise<void> => {
      const h = createLifecycleHarness();
      const finalization = deferred<GatewayResult>();
      const { gateway } = finalizationGateway(finalization.promise);
      const emit = (e: RuntimeViewEvent): number => h.events.push(e);
      await h.lifecycle.run({
        document: finalizationSessionDocument('rejected-page'),
        dataGateway: gateway,
        initialSearch: '',
        emit,
        pageRevisionId: 'rev-c',
      });
      finalization.reject(Object.assign(new Error('finalization lookup failed'), { code }));

      await expect
        .poll((): boolean =>
          h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'rejected-page'),
        )
        .toBe(true);
      expect(h.events.some((e): boolean => e.type === 'invalid')).toBe(false);
      expect(h.getState().pageState.phase).toBe('ready');
      expect(h.getState().preparingFilters).toEqual([]);
      expect(h.getState().filterValues.get('mtime')).toMatchObject({ type: 'timeRange' });
      h.lifecycle.dispose();
    },
  );

  // 会话销毁 / 快速切页：在途数据与候选查询被取消，晚到回执不发布、不发事件；旧筛选状态上的用户提交不写地址也不发事件。
  it.each([
    { label: 'dispose()', switchPage: false },
    { label: 'applySessionInput to another page', switchPage: true },
  ])(
    'cancels in-flight queries and ignores late receipts after $label',
    async ({ switchPage }): Promise<void> => {
      const replaceSearch = vi.fn();
      const navigation = { replaceSearch };
      const h = createLifecycleHarness({ navigation });
      const data = deferred<GatewayResult>();
      const candidates = deferred<{
        kind: 'values';
        candidates: Array<{ value: string; label: string }>;
      }>();
      const signals: { data?: AbortSignal; candidates?: AbortSignal } = {};
      const gateway: RuntimeDataGateway = {
        fetchData: (_query, _diagnostics, signal): Promise<GatewayResult> => {
          signals.data = signal;
          return data.promise;
        },
        fetchDimensionValues: (_dimension, options): typeof candidates.promise => {
          signals.candidates = options?.signal;
          return candidates.promise;
        },
      };
      const emit = (e: RuntimeViewEvent): number => h.events.push(e);
      h.lifecycle.applySessionInput(
        {
          document: regionQueryDocument('disposed-page', true),
          dataGateway: gateway,
          initialSearch: 'region=east',
          pageRevisionId: 'rev-d',
          execution: undefined,
        },
        navigation,
        emit,
      );
      await expect
        .poll((): boolean => signals.data !== undefined && signals.candidates !== undefined)
        .toBe(true);
      const staleFilterState = requiredFixture(
        h.lifecycle.currentFilterState,
        'active filter state',
      );
      expect(signals.data?.aborted).toBe(false);

      if (switchPage) {
        h.lifecycle.applySessionInput(
          {
            document: validInlineDocument(),
            dataGateway: undefined,
            initialSearch: '',
            pageRevisionId: 'rev-e',
            execution: undefined,
          },
          navigation,
          emit,
        );
        await expect
          .poll((): boolean =>
            h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'lifecycle-demo'),
          )
          .toBe(true);
      } else {
        h.lifecycle.dispose();
      }
      expect(signals.data?.aborted).toBe(true);
      expect(signals.candidates?.aborted).toBe(true);
      const eventsAfterTrigger = h.events.length;
      const snapshotsAfterTrigger = h.getState().snapshots;
      const candidatesAfterTrigger = h.getState().dimensionCandidates;

      data.resolve({ rows: [{ amount: 7 }], totalCount: 1 });
      candidates.resolve({ kind: 'values', candidates: [{ value: 'east', label: '华东' }] });
      await drainTasks();
      expect(h.getState().snapshots).toBe(snapshotsAfterTrigger);
      expect(h.getState().dimensionCandidates).toBe(candidatesAfterTrigger);

      // 用户提交落在已销毁会话：旧筛选状态已解除订阅，不写地址、不发 filter-change。
      staleFilterState.write('region', {
        type: 'dimension',
        dimension: 'region',
        values: ['west'],
      });
      await drainTasks();
      expect(h.events.length).toBe(eventsAfterTrigger);
      expect(replaceSearch).not.toHaveBeenCalled();
      h.lifecycle.dispose();
    },
  );

  // 外部 URL：页面加载后宿主仅改动陌生参数时不发 filter-change、不重查、不重置会话；宿主参数始终保留在会话地址里，
  // 用户随后提交筛选时写回的地址仍带宿主参数（关键不变量）。
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  it('NAV-URL-05 keeps the session and host params when only host URL keys change', async (): Promise<void> => {
    const replaceSearch = vi.fn();
    const navigation: RuntimeNavigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const fetchData = vi.fn(
      async (): Promise<FixtureBatch<{ amount: number }>> => ({
        rows: [{ amount: 5 }],
        totalCount: 1,
      }),
    );
    const gateway: RuntimeDataGateway = { fetchData };
    const document = regionQueryDocument('host-url-page');
    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
    const input = (initialSearch: string): RegionSessionInput => ({
      document,
      dataGateway: gateway,
      initialSearch,
      pageRevisionId: 'rev-h',
      execution: undefined,
    });
    h.lifecycle.applySessionInput(input('region=east'), navigation, emit);
    await expect
      .poll((): boolean =>
        h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'host-url-page'),
      )
      .toBe(true);
    await expect.poll((): number => fetchData.mock.calls.length).toBeGreaterThan(0);
    await drainTasks();
    const session = h.lifecycle.currentSession;
    const queriesBefore = fetchData.mock.calls.length;
    const filterChangesBefore = filterChangeEvents(h.events).length;
    replaceSearch.mockClear();

    h.lifecycle.applySessionInput(input('region=east&assistantOpen=1'), navigation, emit);
    await drainTasks();
    expect(h.lifecycle.currentSession).toBe(session);
    expect(fetchData).toHaveBeenCalledTimes(queriesBefore);
    expect(filterChangeEvents(h.events)).toHaveLength(filterChangesBefore);
    expect(replaceSearch.mock.calls).toEqual([]);

    replaceSearch.mockClear();
    const region = h.getState().declarations.find((d): boolean => d.id === 'region');
    if (region?.type === 'dimension') {
      h.lifecycle.writeDimension(region, ['west']);
    }
    expect(replaceSearch).toHaveBeenCalledTimes(1);
    expect(replaceSearch.mock.calls[0]?.[0]).toBe('assistantOpen=1&region=west');
    expect(filterChangeEvents(h.events).at(-1)?.search).toBe('assistantOpen=1&region=west');
    h.lifecycle.dispose();
  });
});
