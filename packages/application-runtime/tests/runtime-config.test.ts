// 守护不变量：应用运行配置每次调用现读注入源不缓存，缺必需字段返回 null 或抛 DQE_CONFIG_ERROR（ADR-0073）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import {
  applyRuntimeAuthHeaders,
  createInjectedDqeGateway,
  installLocalDevRuntimeConfig,
  installRuntimeConfig,
  MISSING_RUNTIME_CONFIG_MESSAGE,
  readPageAssetsRuntimeConfig,
  readPageMetadataBaseUrl,
  readRuntimeConfig,
  resolveRuntimeIdentity,
  RUNTIME_CONFIG_SOURCE_KEY,
  type InjectedRuntimeConfig,
} from '../src/runtime-config';

const FULL_CONFIG: InjectedRuntimeConfig = {
  dqeEndpoint: ' https://dqe.example.com/execute ',
  pageMetadataBaseUrl: ' https://meta.example.com/v1 ',
  authToken: ' tok-1 ',
  operatorId: ' op-1 ',
  workspaceId: ' ws-1 ',
  cftk: ' cftk-1 ',
  columnCandidatesMaxRows: 2500,
};

afterEach((): void => {
  installRuntimeConfig(null);
});

describe('runtime-config readers and installers', (): void => {
  it('returns null when global config is missing or lacks any required field', (): void => {
    expect(readRuntimeConfig()).toBeNull();
    expect(readPageAssetsRuntimeConfig()).toBeNull();
    expect(readPageMetadataBaseUrl()).toBeNull();
    const incomplete = (): Partial<InjectedRuntimeConfig> => ({
      dqeEndpoint: 'https://a',
      authToken: 't',
    });
    expect(readRuntimeConfig(incomplete)).toBeNull();
  });

  it('trims fields, preserves optional settings, and reflects updates without caching', (): void => {
    installRuntimeConfig(FULL_CONFIG);
    const first = readRuntimeConfig();
    expect(first).toEqual({
      dqeEndpoint: 'https://dqe.example.com/execute',
      pageMetadataBaseUrl: 'https://meta.example.com/v1',
      authToken: 'tok-1',
      operatorId: 'op-1',
      workspaceId: 'ws-1',
      cftk: 'cftk-1',
      columnCandidatesMaxRows: 2500,
    });
    expect(readPageMetadataBaseUrl()).toBe('https://meta.example.com/v1');

    installRuntimeConfig({ ...FULL_CONFIG, authToken: 'tok-2', cftk: '   ' });
    const second = readRuntimeConfig();
    expect(second?.authToken).toBe('tok-2');
    expect(second).not.toHaveProperty('cftk');

    installRuntimeConfig(null);
    expect((globalThis as Record<string, unknown>)[RUNTIME_CONFIG_SOURCE_KEY]).toBeUndefined();
  });

  it('allows page assets config without dqeEndpoint while still requiring metadata & identity fields', (): void => {
    const assetsConfig = readPageAssetsRuntimeConfig((): Partial<InjectedRuntimeConfig> => ({
      pageMetadataBaseUrl: ' /api/meta ',
      authToken: 't',
      operatorId: 'o',
      workspaceId: 'w',
    }));
    expect(assetsConfig).toEqual({
      pageMetadataBaseUrl: '/api/meta',
      authToken: 't',
      operatorId: 'o',
      workspaceId: 'w',
      dqeEndpoint: '',
    });
    expect(
      readPageAssetsRuntimeConfig((): Partial<InjectedRuntimeConfig> => ({
        pageMetadataBaseUrl: '/api/meta',
        authToken: '   ',
        operatorId: 'o',
        workspaceId: 'w',
      })),
    ).toBeNull();
  });

  it('每次读取只从同一份注入配置提取一次可选字段，不跨调用复用', (): void => {
    const rows = vi.fn((): number => 1500);
    const source = vi.fn((): InjectedRuntimeConfig => ({
      ...FULL_CONFIG,
      get columnCandidatesMaxRows(): number {
        return rows();
      },
    }));
    expect(readRuntimeConfig(source)?.columnCandidatesMaxRows).toBe(1500);
    expect(readPageAssetsRuntimeConfig(source)?.columnCandidatesMaxRows).toBe(1500);
    expect(source).toHaveBeenCalledTimes(2);
    expect(rows).toHaveBeenCalledTimes(2);
  });

  it('accepts cftk-only config without authToken, operatorId, or workspaceId and resolves default identity scope', (): void => {
    const cftkOnly = (): Partial<InjectedRuntimeConfig> => ({
      dqeEndpoint: ' https://dqe.om/run ',
      pageMetadataBaseUrl: ' https://meta.om/v1 ',
      cftk: ' om-cftk ',
    });
    expect(readPageAssetsRuntimeConfig(cftkOnly)).toEqual({
      dqeEndpoint: 'https://dqe.om/run',
      pageMetadataBaseUrl: 'https://meta.om/v1',
      cftk: 'om-cftk',
    });
    expect(readRuntimeConfig(cftkOnly)).toEqual({
      dqeEndpoint: 'https://dqe.om/run',
      pageMetadataBaseUrl: 'https://meta.om/v1',
      cftk: 'om-cftk',
    });
    expect(resolveRuntimeIdentity(readRuntimeConfig(cftkOnly))).toEqual({
      actorId: 'default',
      workspaceId: 'default',
    });
    expect(resolveRuntimeIdentity(null)).toEqual({ actorId: '', workspaceId: '' });

    const headers = new Headers();
    applyRuntimeAuthHeaders(headers, { cftk: 'om-cftk' });
    expect(headers.get('cftk')).toBe('om-cftk');
    expect(headers.has('X-Auth-Token')).toBe(false);
    expect(headers.has('X-Operator-Id')).toBe(false);
    expect(headers.has('X-Workspace-Id')).toBe(false);
  });

  it('installs local dev defaults only when no runtime config is already present', (): void => {
    installLocalDevRuntimeConfig({ cftk: ' dev-cftk ', operatorId: ' custom-op ' });
    expect(readRuntimeConfig()).toMatchObject({
      operatorId: 'custom-op',
      cftk: 'dev-cftk',
      workspaceId: 'local',
    });

    // Subsequent calls must not overwrite an existing injected config.
    installLocalDevRuntimeConfig({ operatorId: 'should-not-overwrite' });
    expect(readRuntimeConfig()?.operatorId).toBe('custom-op');
  });
});

describe('createInjectedDqeGateway', (): void => {
  it('injects live endpoint and identity headers per request and rejects missing config', async (): Promise<void> => {
    const fetchMock = vi.fn(async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', data: [{ amount: 42 }], total_count: 1 }],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    let current: Partial<InjectedRuntimeConfig> | null = null;
    const gateway = createInjectedDqeGateway(fetchMock as unknown as typeof fetch, undefined, (): Partial<InjectedRuntimeConfig> | null => current);

    const baseQuery: Parameters<typeof gateway.fetchData>[0] = {
      language: 'dqe',
      body: {
        dsl_list: [
          {
            output_metrics: ['amount'],
            output_dims: [],
            filter: { dims: [], metrics: [] },
            order: {},
          },
        ],
      },
      fieldMappings: {
        amount: { queryField: 'amount', type: 'number', role: 'measure' },
      },
      filterValues: [],
    };

    await expect(gateway.fetchData(baseQuery)).rejects.toMatchObject({
      code: 'DQE_CONFIG_ERROR',
      message: MISSING_RUNTIME_CONFIG_MESSAGE,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    current = {
      dqeEndpoint: 'https://dqe.live/run',
      pageMetadataBaseUrl: 'https://meta.live',
      authToken: 'live-token',
      operatorId: 'live-op',
      workspaceId: 'live-ws',
      columnCandidatesMaxRows: 500,
    };
    const result = await gateway.fetchData(baseQuery);
    expect(result.rows).toEqual([{ amount: 42 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('https://dqe.live/run');
    const headers = new Headers(calledInit.headers);
    expect(headers.get('X-Auth-Token')).toBe('live-token');
    expect(headers.get('X-Operator-Id')).toBe('live-op');
    expect(headers.get('X-Workspace-Id')).toBe('live-ws');
    expect(new DqeGatewayError('DQE_CONFIG_ERROR', MISSING_RUNTIME_CONFIG_MESSAGE).code).toBe(
      'DQE_CONFIG_ERROR',
    );

    current = {
      dqeEndpoint: 'https://dqe.om/run',
      pageMetadataBaseUrl: 'https://meta.om/v1',
      cftk: 'om-cftk-live',
    };
    await gateway.fetchData(baseQuery);
    const [, omInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const omHeaders = new Headers(omInit.headers);
    expect(omInit.credentials).toBe('include');
    expect(omHeaders.get('cftk')).toBe('om-cftk-live');
    expect(omHeaders.has('X-Auth-Token')).toBe(false);
    expect(omHeaders.has('X-Operator-Id')).toBe(false);
    expect(omHeaders.has('X-Workspace-Id')).toBe(false);
  });
});
