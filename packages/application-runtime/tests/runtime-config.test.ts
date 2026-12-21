// 守护不变量：应用运行配置每次调用现读注入源不缓存，缺必需字段返回 null 或抛 DQE_CONFIG_ERROR（ADR-0073）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import {
  createInjectedDqeGateway,
  installLocalDevRuntimeConfig,
  installRuntimeConfig,
  MISSING_RUNTIME_CONFIG_MESSAGE,
  readPageAssetsRuntimeConfig,
  readPageMetadataBaseUrl,
  readRuntimeConfig,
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
  it('returns null when global config is missing or lacks required endpoint', (): void => {
    expect(readRuntimeConfig()).toBeNull();
    expect(readPageAssetsRuntimeConfig()).toBeNull();
    expect(readPageMetadataBaseUrl()).toBeNull();
    const dqeOnly = (): Partial<InjectedRuntimeConfig> => ({
      dqeEndpoint: ' https://a ',
    });
    expect(readRuntimeConfig(dqeOnly)).toEqual({
      dqeEndpoint: 'https://a',
      pageMetadataBaseUrl: '',
    });
    expect(readRuntimeConfig((): Partial<InjectedRuntimeConfig> => ({ cftk: 'x' }))).toBeNull();
  });

  it('trims fields, preserves optional metadata without defaults, and reflects updates without caching', (): void => {
    installRuntimeConfig({
      ...FULL_CONFIG,
      env: ' staging ',
      userNo: ' u001 ',
      userId: ' id-1 ',
      userName: ' Alice ',
    });
    const first = readRuntimeConfig();
    expect(first).toEqual({
      dqeEndpoint: 'https://dqe.example.com/execute',
      pageMetadataBaseUrl: 'https://meta.example.com/v1',
      authToken: 'tok-1',
      operatorId: 'op-1',
      workspaceId: 'ws-1',
      cftk: 'cftk-1',
      env: 'staging',
      userNo: 'u001',
      userId: 'id-1',
      userName: 'Alice',
      columnCandidatesMaxRows: 2500,
    });
    expect(readPageMetadataBaseUrl()).toBe('https://meta.example.com/v1');

    installRuntimeConfig({ ...FULL_CONFIG, authToken: 'tok-2', cftk: '   ' });
    const second = readRuntimeConfig();
    expect(second?.authToken).toBe('tok-2');
    expect(second).not.toHaveProperty('cftk');
    expect(second).not.toHaveProperty('env');
    expect(second).not.toHaveProperty('userNo');

    installRuntimeConfig(null);
    expect((globalThis as Record<string, unknown>)[RUNTIME_CONFIG_SOURCE_KEY]).toBeUndefined();
  });

  it('allows page assets config with only pageMetadataBaseUrl and no identity or cftk fields', (): void => {
    const assetsConfig = readPageAssetsRuntimeConfig((): Partial<InjectedRuntimeConfig> => ({
      pageMetadataBaseUrl: ' /api/meta ',
    }));
    expect(assetsConfig).toEqual({
      pageMetadataBaseUrl: '/api/meta',
      dqeEndpoint: '',
    });
    expect(
      readPageAssetsRuntimeConfig((): Partial<InjectedRuntimeConfig> => ({
        pageMetadataBaseUrl: '   ',
        cftk: 'tok',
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
  it('sends requests with credentials include and optional cftk without legacy identity headers or auth pre-check', async (): Promise<void> => {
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
    const gateway = createInjectedDqeGateway(
      fetchMock as unknown as typeof fetch,
      undefined,
      (): Partial<InjectedRuntimeConfig> | null => current,
    );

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
      columnCandidatesMaxRows: 500,
    };
    const result = await gateway.fetchData(baseQuery);
    expect(result.rows).toEqual([{ amount: 42 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('https://dqe.live/run');
    expect(calledInit.credentials).toBe('include');
    const headers = new Headers(calledInit.headers);
    expect(headers.has('X-Auth-Token')).toBe(false);
    expect(headers.has('X-Operator-Id')).toBe(false);
    expect(headers.has('X-Workspace-Id')).toBe(false);
    expect(headers.has('cftk')).toBe(false);

    current = { ...current, cftk: 'live-cftk' };
    await gateway.fetchData(baseQuery);
    const secondHeaders = new Headers((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers);
    expect(secondHeaders.get('cftk')).toBe('live-cftk');
    expect(new DqeGatewayError('DQE_CONFIG_ERROR', MISSING_RUNTIME_CONFIG_MESSAGE).code).toBe(
      'DQE_CONFIG_ERROR',
    );
  });

  it('invokes requestLogin on HTTP 401 or backend auth failure codes', async (): Promise<void> => {
    const requestLogin = vi.fn();
    let nextResponse = (): Response => new Response(null, { status: 401 });
    const gateway = createInjectedDqeGateway(
      (async (): Promise<Response> => nextResponse()) as unknown as typeof fetch,
      undefined,
      (): Partial<InjectedRuntimeConfig> => ({ dqeEndpoint: 'https://dqe.live/run' }),
      { requestLogin },
    );
    const query: Parameters<typeof gateway.fetchData>[0] = {
      language: 'dqe',
      body: {
        dsl_list: [
          { output_metrics: ['amount'], output_dims: [], filter: { dims: [], metrics: [] }, order: {} },
        ],
      },
      fieldMappings: { amount: { queryField: 'amount', type: 'number', role: 'measure' } },
      filterValues: [],
    };
    await expect(gateway.fetchData(query)).rejects.toMatchObject({ code: 'DQE_AUTH_REQUIRED' });
    expect(requestLogin).toHaveBeenCalledTimes(1);

    nextResponse = (): Response =>
      new Response(JSON.stringify({ retCode: 'UNAUTHENTICATED', retDesc: 'login expired' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    await expect(gateway.fetchData(query)).rejects.toMatchObject({ code: 'DQE_ENVELOPE_ERROR' });
    expect(requestLogin).toHaveBeenCalledTimes(2);
  });
});
