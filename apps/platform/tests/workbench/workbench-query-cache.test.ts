import { orchestrate, type DataGateway, type DataGatewayResult } from '@metriccanvas/engine';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { parsePage, supportedVersions, type PageDocument } from '@metriccanvas/page';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installRuntimeConfig } from '../../src/lib/runtime-config';
import { createPlatformSession } from '../../src/lib/integration/session';
import { createPlatformServices } from '../../src/lib/integration/services';
import { executeDataSourcePreview } from '../../src/lib/workbench/data-studio/data-source-verify';
import { withWorkbenchQueryCache } from '../../src/lib/workbench/workbench-query-cache';
import { requireFixtureValue } from '../support/require-fixture-value';

function makeQuery(metric: string, region = '华东'): EffectiveQuery {
  return {
    language: 'dqe',
    body: {
      dsl_list: [
        {
          output_dims: ['region'],
          output_metrics: [metric],
          filter: { dims: [{ name: 'region', values: [region] }], metrics: [] },
          order: {},
        },
      ],
    },
    fieldMappings: {
      region: { queryField: 'region', type: 'string', role: 'dimension' },
      metric: { queryField: metric, type: 'number', role: 'measure' },
    },
    filterValues: [],
  };
}

function makePreviewPageDocument(): PageDocument {
  return {
    schemaVersion: requireFixtureValue(supportedVersions().at(-1), '最新支持版本'),
    id: 'cache-preview-page',
    layout: 'dashboard',
    meta: { title: '试跑缓存复用测试' },
    dataSources: {
      sales: {
        fields: {
          region: {
            type: 'string',
            role: 'dimension',
            nullable: false,
            label: '区域',
            queryField: 'region',
          },
          revenue: {
            type: 'number',
            role: 'measure',
            nullable: false,
            label: '收入',
            queryField: 'revenue',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['region'],
                  output_metrics: ['revenue'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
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
            props: {
              columns: [
                { field: 'region', title: '区域' },
                { field: 'revenue', title: '收入' },
              ],
            },
          },
        ],
      },
    ],
  } as unknown as PageDocument;
}

afterEach((): void => {
  installRuntimeConfig(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('workbench/workbench-query-cache', (): void => {
  it('reuses DataSourceStudio preview result when the canvas orchestrates the same query signature', async (): Promise<void> => {
    const fetchData = vi.fn(
      async (): Promise<DataGatewayResult> => ({
        rows: [{ region: '华东', revenue: 420 }],
        totalCount: 1,
      }),
    );
    const cached = withWorkbenchQueryCache({ fetchData });
    const doc = makePreviewPageDocument();

    // 1. DataSource Studio trial run executes query through cached workbenchGateway.
    const preview = await executeDataSourcePreview(
      doc,
      'sales',
      cached,
      new AbortController().signal,
    );
    expect(preview.rows).toEqual([{ region: '华东', revenue: 420 }]);
    expect(fetchData).toHaveBeenCalledTimes(1);

    // 2. Workbench canvas mounts and orchestrates the same query (even with pageRevisionId context).
    const parsed = parsePage(doc);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const canvasRows = await new Promise<unknown[]>((resolve, reject): void => {
      const stop = orchestrate(parsed.page, cached, undefined, {
        pageRevisionId: 'rev-canvas-1',
      }).subscribe((snapshots): void => {
        const snap = snapshots.get('sales');
        if (!snap || snap.status === 'loading') {
          return;
        }
        queueMicrotask(stop);
        if (snap.status === 'ready') {
          resolve(snap.rows);
        } else {
          reject(new Error(`unexpected status: ${snap.status}`));
        }
      });
    });

    expect(canvasRows).toEqual([{ region: '华东', revenue: 420 }]);
    // Zero second backend fetch!
    expect(fetchData).toHaveBeenCalledTimes(1);
  });

  it('misses cache on different query signatures or locale and clones cached results defensively', async (): Promise<void> => {
    let call = 0;
    const fetchData = vi.fn(async (query: EffectiveQuery): Promise<DataGatewayResult> => {
      call += 1;
      return {
        rows: [{ metric: call, tag: String(query.body?.dsl_list?.[0]?.output_metrics) }],
        totalCount: 1,
      };
    });
    const cached = withWorkbenchQueryCache({ fetchData });

    const q1 = makeQuery('revenue', '华东');
    const q2 = makeQuery('orders', '华东');

    const first = await cached.fetchData(q1, { pageId: 'p1', locale: 'zh-CN' });
    first.rows[0].metric = 9999;

    const hit = await cached.fetchData(q1, {
      pageId: 'p2',
      pageRevisionId: 'rev-2',
      locale: 'zh-CN',
    });
    expect(hit.rows[0].metric).toBe(1);
    expect(fetchData).toHaveBeenCalledTimes(1);

    // Different locale penetrates cache.
    await cached.fetchData(q1, { locale: 'en-US' });
    expect(fetchData).toHaveBeenCalledTimes(2);

    // Different query penetrates cache.
    await cached.fetchData(q2, { locale: 'zh-CN' });
    expect(fetchData).toHaveBeenCalledTimes(3);
  });

  it('never caches failed, 401/403 auth-error, or cancelled responses', async (): Promise<void> => {
    const errors = [
      new DqeGatewayError('DQE_AUTH_REQUIRED', '需要登录'),
      new DqeGatewayError('DQE_FORBIDDEN', '无权限'),
      new DqeGatewayError('DQE_CANCELLED', '已取消'),
      new Error('network down'),
    ];
    let attempt = 0;
    const fetchData = vi.fn(async (): Promise<DataGatewayResult> => {
      const err = errors[attempt++];
      if (err) {
        throw err;
      }
      return { rows: [{ metric: 10 }], totalCount: 1 };
    });
    const cached = withWorkbenchQueryCache({ fetchData });
    const q = makeQuery('revenue');

    for (let i = 0; i < errors.length; i += 1) {
      await expect(cached.fetchData(q)).rejects.toThrow();
    }
    expect(fetchData).toHaveBeenCalledTimes(errors.length);

    // Subsequent success resolves and then caches.
    await expect(cached.fetchData(q)).resolves.toEqual({ rows: [{ metric: 10 }], totalCount: 1 });
    await expect(cached.fetchData(q)).resolves.toEqual({ rows: [{ metric: 10 }], totalCount: 1 });
    expect(fetchData).toHaveBeenCalledTimes(errors.length + 1);

    // Pre-aborted signal bypasses cache hit and forwards to gateway.
    const aborted = new AbortController();
    aborted.abort();
    await cached.fetchData(q, undefined, aborted.signal);
    expect(fetchData).toHaveBeenCalledTimes(errors.length + 2);
  });

  it('expires entries after TTL, evicts LRU beyond maxEntries, and invalidates on clear() including in-flight requests', async (): Promise<void> => {
    let clock = 1_000;
    let resolveInFlight!: (value: DataGatewayResult) => void;
    let count = 0;
    const fetchData = vi.fn((query: EffectiveQuery): Promise<DataGatewayResult> => {
      count += 1;
      const rawMetrics = query.body?.dsl_list?.[0]?.output_metrics;
      const metric = Array.isArray(rawMetrics) ? String(rawMetrics[0] ?? '') : '';
      if (metric === 'inflight') {
        return new Promise<DataGatewayResult>((resolve): void => {
          resolveInFlight = resolve;
        });
      }
      return Promise.resolve({ rows: [{ metric, seq: count }], totalCount: 1 });
    });
    const cached = withWorkbenchQueryCache({ fetchData } satisfies DataGateway, {
      ttlMs: 15_000,
      maxEntries: 2,
      now: (): number => clock,
    });

    const qa = makeQuery('a');
    const qb = makeQuery('b');
    const qc = makeQuery('c');

    // cache: [a]
    await cached.fetchData(qa);
    // cache: [a, b]
    await cached.fetchData(qb);
    // refresh a -> cache: [b, a]
    await cached.fetchData(qa);
    expect(fetchData).toHaveBeenCalledTimes(2);

    // evicts b -> cache: [a, c]
    await cached.fetchData(qc);
    expect(fetchData).toHaveBeenCalledTimes(3);

    // a still cached
    await cached.fetchData(qa);
    expect(fetchData).toHaveBeenCalledTimes(3);

    // b was evicted -> refetched
    await cached.fetchData(qb);
    expect(fetchData).toHaveBeenCalledTimes(4);

    // TTL expiry.
    clock += 15_000;
    await cached.fetchData(qb);
    expect(fetchData).toHaveBeenCalledTimes(5);

    // clear() invalidates immediately and prevents in-flight completion from polluting cache.
    const qInFlight = makeQuery('inflight');
    const pending = cached.fetchData(qInFlight);
    expect(fetchData).toHaveBeenCalledTimes(6);

    cached.clear();
    resolveInFlight({ rows: [{ metric: 'inflight', seq: 6 }], totalCount: 1 });
    await pending;

    // Must miss because clear() happened while request was in-flight.
    const pending2 = cached.fetchData(qInFlight);
    expect(fetchData).toHaveBeenCalledTimes(7);
    resolveInFlight({ rows: [{ metric: 'inflight', seq: 7 }], totalCount: 1 });
    await pending2;
  });

  it('wraps only services.workbenchGateway (cleared on session invalidate) and leaves services.dataGateway uncached', async (): Promise<void> => {
    vi.stubGlobal('location', { origin: 'http://localhost' });
    const config = {
      dqeEndpoint: '/dqe/execute',
      pageMetadataBaseUrl: '/page-assets',
      authToken: 'tok-1',
      operatorId: 'op-1',
      workspaceId: 'ws-1',
    };
    installRuntimeConfig(config);
    const fetchMock = vi.fn(
      async (): Promise<Response> =>
        Response.json({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', data: [{ region: '华东', revenue: 88 }], total_count: 1 }],
        }),
    );
    const session = createPlatformSession({
      fetchImpl: fetchMock as unknown as typeof fetch,
      readConfig: (): {
        dqeEndpoint: string;
        pageMetadataBaseUrl: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => config,
    });
    const services = createPlatformServices(
      session,
      {
        base: '/',
        resolve: (path: string): string => path,
        navigate: async (): Promise<true> => true,
        canLeave: async (): Promise<boolean> => true,
        replaceSearch: (): void => {},
        current: (): URL => new URL('http://localhost/'),
        checkpoint: (): { href: string; revision: number } => ({
          href: 'http://localhost/',
          revision: 0,
        }),
        subscribe: (): (() => void) => (): void => {},
        registerGuard: (): (() => void) => (): void => {},
        destroy: (): void => {},
      },
      { embedded: false },
    );

    const q = makeQuery('revenue');
    await services.workbenchGateway.fetchData(q);
    await services.workbenchGateway.fetchData(q);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Exact revision preview dataGateway is NOT cached.
    await services.dataGateway.fetchData(q);
    await services.dataGateway.fetchData(q);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // session.destroy() triggers onInvalidate and clears workbenchGateway cache (no stale hit).
    session.destroy();
    await expect(services.workbenchGateway.fetchData(q)).rejects.toMatchObject({
      code: 'DQE_CONFIG_ERROR',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
