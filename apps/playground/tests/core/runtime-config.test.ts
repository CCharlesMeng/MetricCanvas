import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EffectiveQuery, JsonObject } from '@metriccanvas/page/internal';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { createL2DataGateway } from '../../fixtures/l2-preview';
import { createPlatformSession } from '../../../platform/src/lib/integration/session';
import {
  MISSING_RUNTIME_CONFIG_MESSAGE,
  createInjectedDqeGateway,
  createPlaygroundDqeGateway,
  installLocalDevRuntimeConfig,
  installRuntimeConfig,
  readPageMetadataBaseUrl,
  readRuntimeConfig,
} from '../../src/lib/runtime-config';

const completeConfig = {
  dqeEndpoint: 'https://dqe.example/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
  pageMetadataBaseUrl: 'https://pages.example/rest/cdi/pageassets/v1',
  authToken: 'token-1',
  operatorId: 'developer-1',
  workspaceId: 'ws-1',
};

const dslItem: JsonObject = {
  output_metrics: ['NA客户数'],
  output_dims: ['客户级别'],
  filter: { time: { period: 'month', is_aggregate: true, start: '2026-07', end: '2026-07' } },
  order: {},
};

const query: EffectiveQuery = {
  language: 'dqe',
  body: { dsl_list: [dslItem] },
  fieldMappings: {
    'customer-level': { queryField: '客户级别', type: 'string', role: 'dimension' },
    'na-customer-count': { queryField: 'NA客户数', type: 'number', role: 'measure' },
  },
  filterValues: [],
};

function successResponse(): Response {
  return new Response(
    JSON.stringify({
      retCode: 'CBC.0000',
      results: [
        {
          code: 'SUCCESS',
          data: [{ 客户级别: '卓越NA', NA客户数: 15 }],
          total_count: 1,
        },
      ],
    }),
  );
}

afterEach((): void => {
  installRuntimeConfig(null);
  vi.unstubAllEnvs();
});

describe('L2 数据网关注册表', (): void => {
  it.each(['constructor', '__proto__', 'toString', 'missing', undefined])(
    '未注册的名称 %s 不创建数据网关',
    (kind): void => {
      const fetchData = vi.fn();
      const options = { baseGateway: { fetchData }, state: 'ready', origin: 'http://localhost' };
      expect(createL2DataGateway(options, kind)).toBeUndefined();
      expect(fetchData).not.toHaveBeenCalled();
    },
  );

  it('已注册的图表网关将未命中的请求交给基础数据网关', async (): Promise<void> => {
    const result = { rows: [], totalCount: 0 };
    const fetchData = vi.fn(async (): Promise<typeof result> => result);
    const gateway = createL2DataGateway(
      {
        baseGateway: { fetchData },
        state: 'ready',
        origin: 'http://localhost',
      },
      'l2-charts',
    );
    expect(await gateway.fetchData(query)).toBe(result);
    expect(fetchData).toHaveBeenCalledTimes(1);
    expect(fetchData).toHaveBeenCalledWith(query, undefined, undefined);
  });
});

describe('运行配置注入面', (): void => {
  it('Windows 开发配置的 cftk 加入浏览器发出的 DQE 请求头', async (): Promise<void> => {
    vi.stubEnv('PLAYGROUND_CLOUDIOC_CFTK', 'configured-browser-cftk');
    installLocalDevRuntimeConfig();
    const headers: Headers[] = [];
    const gateway = createPlaygroundDqeGateway((async (_input, init): Promise<Response> => {
      headers.push(new Headers(init?.headers));
      return successResponse();
    }) as typeof fetch);
    await gateway.fetchData(query);
    expect(headers[0].get('cftk')).toBe('configured-browser-cftk');
    expect(headers[0].get('X-Auth-Token')).toBeNull();
  });

  it('未启用配置和生产构建不向浏览器请求添加 cftk', async (): Promise<void> => {
    installLocalDevRuntimeConfig();
    const headers: Headers[] = [];
    const gateway = createPlaygroundDqeGateway((async (_input, init): Promise<Response> => {
      headers.push(new Headers(init?.headers));
      return successResponse();
    }) as typeof fetch);
    vi.stubEnv('PLAYGROUND_CLOUDIOC_CFTK', '');
    await gateway.fetchData(query);
    vi.stubEnv('PLAYGROUND_CLOUDIOC_CFTK', 'must-not-send');
    vi.stubEnv('DEV', false);
    await gateway.fetchData(query);
    expect(headers.map((header): string | null => header.get('cftk'))).toEqual([null, null]);
  });
  it('开发默认端点使用同源相对路径，IP 访问时不会请求浏览者的回环地址', async (): Promise<void> => {
    installLocalDevRuntimeConfig();
    expect(readRuntimeConfig()).toMatchObject({
      dqeEndpoint: '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
      pageMetadataBaseUrl: '/rest/cdi/cdinl2databuilderservice/v1',
    });
    const requests: string[] = [];
    const gateway = createInjectedDqeGateway((async (input): Promise<Response> => {
      requests.push(new URL(String(input), 'https://192.168.1.25:5174/pages/demo').href);
      return successResponse();
    }) as typeof fetch);
    await gateway.fetchData(query);
    expect(requests).toEqual([
      'https://192.168.1.25:5174/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    ]);
  });

  it('本地 mock 可覆盖端点与 cftk，但不覆盖已有门户配置', (): void => {
    installLocalDevRuntimeConfig({
      pageMetadataBaseUrl: ' https://pages.example/v1 ',
      cftk: ' mock-cftk ',
    });
    expect(readPageMetadataBaseUrl()).toBe('https://pages.example/v1');
    expect(readRuntimeConfig()).toMatchObject({ cftk: 'mock-cftk', authToken: 'local-dev' });
    installRuntimeConfig({ ...completeConfig, cftk: 'portal-cftk' });
    installLocalDevRuntimeConfig({ cftk: 'should-not-replace' });
    expect(readRuntimeConfig()).toEqual({ ...completeConfig, cftk: 'portal-cftk' });
  });

  it('空的本地覆盖项保留默认配置，未提供 cftk 时不产生伪造凭据', (): void => {
    installLocalDevRuntimeConfig({ pageMetadataBaseUrl: ' ', authToken: '', cftk: ' ' });
    expect(readRuntimeConfig()).toMatchObject({ authToken: 'local-dev' });
    expect(readRuntimeConfig()?.cftk).toBeUndefined();
  });
  it('每次读取都现读注入源，不快照', (): void => {
    expect(readRuntimeConfig()).toBeNull();
    installRuntimeConfig(completeConfig);
    expect(readRuntimeConfig()).toEqual(completeConfig);
    installRuntimeConfig({ ...completeConfig, authToken: 'token-2' });
    expect(readRuntimeConfig()?.authToken).toBe('token-2');
  });

  it('列候选扫描上限由注入源现读，非法配置不发请求', async (): Promise<void> => {
    installLocalDevRuntimeConfig({ columnCandidatesMaxRows: 1200 });
    expect(readRuntimeConfig()?.columnCandidatesMaxRows).toBe(1200);
    const fetchImpl = vi.fn(async (): Promise<Response> => successResponse());
    const gateway = createInjectedDqeGateway(fetchImpl);
    const candidates = {
      query,
      field: 'customer-level',
      queryField: '客户级别',
      search: '',
      offset: 0,
      limit: 50,
    };
    expect(await gateway.fetchColumnCandidates?.(candidates)).toMatchObject({ kind: 'values' });
    installRuntimeConfig({ ...completeConfig, columnCandidatesMaxRows: -1 });
    expect(readRuntimeConfig()?.columnCandidatesMaxRows).toBe(-1);
    fetchImpl.mockClear();
    await expect(gateway.fetchColumnCandidates?.(candidates)).rejects.toMatchObject({
      code: 'DQE_CONFIG_ERROR',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('平台会话保留候选上限并传给同一注入网关，调整上限不影响普通表格查询', async (): Promise<void> => {
    let config = { ...completeConfig, columnCandidatesMaxRows: 1200 };
    const fetchImpl = vi.fn(async (): Promise<Response> => successResponse());
    const session = createPlatformSession({ readConfig: (): typeof config => config, fetchImpl });
    const gateway = createInjectedDqeGateway(session.fetchImpl, undefined, session.readConfig);
    const candidates = {
      query,
      field: 'customer-level',
      queryField: '客户级别',
      search: '',
      offset: 0,
      limit: 50,
    };
    try {
      expect(session.readConfig()?.columnCandidatesMaxRows).toBe(1200);
      expect(await gateway.fetchColumnCandidates?.(candidates)).toMatchObject({ kind: 'values' });
      config = { ...config, columnCandidatesMaxRows: 0 };
      fetchImpl.mockClear();
      await expect(gateway.fetchColumnCandidates?.(candidates)).rejects.toMatchObject({
        code: 'DQE_CONFIG_ERROR',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(await gateway.fetchData(query)).toMatchObject({ totalCount: 1 });
      expect(session.isActive()).toBe(true);
    } finally {
      session.destroy();
    }
  });

  it('缺少必需的 dqeEndpoint 时视为未注入，空白可选字段被忽略', (): void => {
    installRuntimeConfig({ ...completeConfig, authToken: '   ' });
    expect(readRuntimeConfig()).toMatchObject({
      dqeEndpoint: completeConfig.dqeEndpoint,
      pageMetadataBaseUrl: completeConfig.pageMetadataBaseUrl,
    });
    expect(readRuntimeConfig()).not.toHaveProperty('authToken');
    installRuntimeConfig({ ...completeConfig, dqeEndpoint: '   ' });
    expect(readRuntimeConfig()).toBeNull();
  });

  it('DQE 请求带上现读的端点、credentials include 与可选 cftk，不注入旧身份头', async (): Promise<void> => {
    installRuntimeConfig({ ...completeConfig, cftk: 'cftk-1' });
    const requests: Array<{
      input: string;
      credentials?: RequestCredentials;
      cftk: string | null;
      legacyHeaders: Array<string | null>;
    }> = [];
    const gateway = createInjectedDqeGateway((async (input, init): Promise<Response> => {
      const headers = new Headers(init?.headers);
      requests.push({
        input: String(input),
        credentials: init?.credentials,
        cftk: headers.get('cftk'),
        legacyHeaders: [
          headers.get('X-Auth-Token'),
          headers.get('X-Operator-Id'),
          headers.get('X-Workspace-Id'),
        ],
      });
      return successResponse();
    }) as typeof fetch);

    await gateway.fetchData(query);
    expect(requests).toEqual([
      {
        input: completeConfig.dqeEndpoint,
        credentials: 'include',
        cftk: 'cftk-1',
        legacyHeaders: [null, null, null],
      },
    ]);
  });

  it('更换 cftk 后下一次请求带上新值，不必重建网关', async (): Promise<void> => {
    installRuntimeConfig({ ...completeConfig, cftk: 'cftk-1' });
    const cftkValues: Array<string | null> = [];
    const gateway = createInjectedDqeGateway((async (_input, init): Promise<Response> => {
      cftkValues.push(new Headers(init?.headers).get('cftk'));
      return successResponse();
    }) as typeof fetch);

    await gateway.fetchData(query);
    installRuntimeConfig({ ...completeConfig, cftk: 'cftk-2' });
    await gateway.fetchData(query);
    expect(cftkValues).toEqual(['cftk-1', 'cftk-2']);
  });

  it('未注入时取数失败明确说是未注入运行配置，不是传输失败', async (): Promise<void> => {
    const gateway = createInjectedDqeGateway((async (): Promise<never> => {
      throw new Error('should not fetch');
    }) as typeof fetch);

    const caught = await gateway.fetchData(query).then(
      (): never => {
        throw new Error('expected failure');
      },
      (error: unknown): unknown => error,
    );

    expect(caught).toBeInstanceOf(DqeGatewayError);
    expect(caught).toMatchObject({
      code: 'DQE_CONFIG_ERROR',
      message: MISSING_RUNTIME_CONFIG_MESSAGE,
    });
    expect(String(caught)).not.toMatch(/不可达|TRANSPORT/i);
  });
});
