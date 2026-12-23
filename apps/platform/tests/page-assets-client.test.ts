import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizePageDocument } from '@metriccanvas/page';
import { createPageAssetServices } from '../src/lib/page-assets';
import * as storage from '../src/lib/workbench/session/authoring-storage';
import documentFixture from './workbench/fixtures/document-edit.json';
import { createPageAssetsClient } from '../src/lib/page-assets/java-adapter';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
} from '../src/lib/workbench/session/authoring-coordinator';
import { installRuntimeConfig } from '../src/lib/runtime-config';

const config = {
  dqeEndpoint: '/dqe',
  pageMetadataBaseUrl: 'https://pages.example/rest/cdi/cdinl2databuilderservice/v1/',
  authToken: 'token-1',
  operatorId: 'operator-1',
  workspaceId: 'ws-1',
};
const document = { id: 'report', schemaVersion: '6.5', title: '报告' };
const providerRevision = {
  retCode: 'CBC.0000',
  retDesc: '',
  page_metadata_id: 'metadata-1',
  page_id: 'report',
  revision_id: 'rev-1',
  revision_number: 1,
  page_metadata_definition: JSON.stringify(document),
  created_at: '2026-09-08T00:00:00Z',
  updated_at: '2026-09-08T00:00:00Z',
};
const command = {
  baseRevisionId: null,
  document,
  idempotencyKey: 'save-1',
  pageIdConfirmed: true,
};

afterEach((): void => installRuntimeConfig(null));

it('页面元数据读写携带跨源凭据，cftk 随运行配置更新且可移除', async (): Promise<void> => {
  const fetchImpl = vi.fn<typeof fetch>(async (input): Promise<Response> =>
    String(input).includes('?')
      ? Response.json({ retCode: '0', page_metadata_list: [providerRevision], total: 1 })
      : Response.json(providerRevision),
  );
  const client = createPageAssetsClient({ fetchImpl });
  const signal = new AbortController().signal;
  installRuntimeConfig({ ...config, cftk: ' mock-cftk-1 ' });
  await client.getLatest('report', signal);
  for (const [, init] of fetchImpl.mock.calls) {
    expect(init?.credentials).toBe('include');
    expect(init?.signal).toBe(signal);
    expect(new Headers(init?.headers).get('cftk')).toBe('mock-cftk-1');
  }
  installRuntimeConfig({ ...config, cftk: 'mock-cftk-2' });
  await client.saveRevision('report', command);
  await client.saveRevision('report', {
    ...command,
    baseRevisionId: 'rev-1',
    resourceId: 'metadata-1',
  });
  for (const [, init] of fetchImpl.mock.calls.slice(2)) {
    expect(init?.credentials).toBe('include');
    expect(new Headers(init?.headers).get('cftk')).toBe('mock-cftk-2');
  }
  installRuntimeConfig({ ...config, cftk: ' ' });
  await client.listPages();
  expect(new Headers(fetchImpl.mock.calls.at(-1)?.[1]?.headers).has('cftk')).toBe(false);
});

it('uses YAML publication state and sends explicit state and draft comments', async (): Promise<void> => {
  installRuntimeConfig(config);
  const fetchImpl = vi.fn<typeof fetch>(async (_input, init): Promise<Response> => {
    if (init?.method === 'GET') {
      return Response.json({
        retCode: 'CBC.0000',
        page_metadata_list: [{ ...providerRevision, is_draft: false }],
        total: 1,
      });
    }
    return Response.json({ ...providerRevision, is_draft: false });
  });
  const client = createPageAssetsClient({ fetchImpl });
  expect((await client.listPages()).pages[0].publishedRevision).toEqual({ revisionId: 'rev-1' });
  await expect(
    client.saveRevision('report', {
      ...command,
      resourceId: 'metadata-1',
      baseRevisionId: 'rev-0',
      isDraft: false,
    }),
  ).resolves.toMatchObject({ isDraft: false });
  expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({
    layout: 'dashboard',
    page_metadata_definition: document,
    base_revision_id: 'rev-0',
    is_draft: false,
  });
  await client.saveRevision('report', {
    ...command,
    resourceId: 'metadata-1',
    baseRevisionId: 'rev-1',
    comment: '调整标题',
  });
  expect(JSON.parse(String(fetchImpl.mock.calls[2][1]?.body))).toEqual({
    layout: 'dashboard',
    page_metadata_definition: document,
    base_revision_id: 'rev-1',
    is_draft: true,
    comment: '调整标题',
  });
});

describe('静态平台页面资产客户端', (): void => {
  it('目录与详情按已确认的 user-page-metadata 契约读取', async (): Promise<void> => {
    installRuntimeConfig(config);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = createPageAssetsClient({
      fetchImpl: async (input, init): Promise<Response> => {
        calls.push({ url: String(input), init });
        return String(input).includes('?')
          ? Response.json({
              retCode: '0',
              page_metadata_list: [providerRevision],
              total: 1,
              page_no: 1,
              page_size: 1000,
            })
          : Response.json(providerRevision);
      },
    });

    await expect(client.listPages()).resolves.toEqual({
      pages: [
        {
          pageId: 'report',
          latestRevision: { revisionId: 'rev-1' },
          publishedRevision: null,
          visibility: 'visible',
        },
      ],
      nextPageId: null,
    });
    await expect(client.getLatest('report')).resolves.toMatchObject({
      pageId: 'report',
      revisionId: 'rev-1',
      revisionNumber: 1,
      document,
    });

    expect(calls.map((call): string => call.url)).toEqual([
      `${config.pageMetadataBaseUrl}user-page-metadata?pageNo=1&pageSize=1000&needDefinition=false&layout=dashboard`,
      `${config.pageMetadataBaseUrl}user-page-metadata?pageNo=1&pageSize=1000&needDefinition=false&layout=dashboard`,
      `${config.pageMetadataBaseUrl}user-page-metadata/metadata-1`,
    ]);
    for (const { init } of calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get('accept')).toBe('application/json');
      expect(headers.has('X-Auth-Token')).toBe(false);
      expect(headers.has('X-Operator-Id')).toBe(false);
      expect(headers.has('X-Workspace-Id')).toBe(false);
    }
  });

  it('首建使用 POST，后续修订先解析记录 id 再使用 PUT', async (): Promise<void> => {
    installRuntimeConfig(config);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = createPageAssetsClient({
      fetchImpl: async (input, init): Promise<Response> => {
        calls.push({ url: String(input), init });
        if (String(input).includes('?')) {
          return Response.json({ retCode: '0', page_metadata_list: [providerRevision], total: 1 });
        }
        return Response.json({
          ...providerRevision,
          revision_id: init?.method === 'PUT' ? 'rev-2' : 'rev-1',
          revision_number: init?.method === 'PUT' ? 2 : 1,
        });
      },
    });

    await client.saveRevision('report', command);
    await expect(
      client.saveRevision('report', { ...command, baseRevisionId: 'rev-1' }),
    ).resolves.toMatchObject({ revisionId: 'rev-2', revisionNumber: 2 });

    expect(calls.map(({ url, init }): Array<string | undefined> => [init?.method, url])).toEqual([
      ['POST', `${config.pageMetadataBaseUrl}user-page-metadata`],
      [
        'GET',
        `${config.pageMetadataBaseUrl}user-page-metadata?pageNo=1&pageSize=1000&needDefinition=false&layout=dashboard`,
      ],
      ['PUT', `${config.pageMetadataBaseUrl}user-page-metadata/metadata-1`],
    ]);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      page_id: 'report',
      layout: 'dashboard',
      page_metadata_definition: document,
      is_draft: true,
    });
    expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({
      layout: 'dashboard',
      page_metadata_definition: document,
      base_revision_id: 'rev-1',
      is_draft: true,
    });
  });

  it('每次请求现读基址与 cftk，不发送旧身份头且不保留 Node 同源回退', async (): Promise<void> => {
    installRuntimeConfig(config);
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createPageAssetsClient({
      fetchImpl: async (input, init): Promise<Response> => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return Response.json({ retCode: '0', page_metadata_list: [], total: 0 });
      },
    });
    await client.listPages();
    installRuntimeConfig({
      ...config,
      pageMetadataBaseUrl: '/new-assets/user-page-metadata',
      cftk: 'cftk-live-2',
    });
    await client.listPages();
    expect(calls[1]?.url).toBe(
      '/new-assets/user-page-metadata?pageNo=1&pageSize=1000&needDefinition=false&layout=dashboard',
    );
    expect(calls[1]?.headers.get('cftk')).toBe('cftk-live-2');
    expect(calls[1]?.headers.has('X-Auth-Token')).toBe(false);
    expect(calls[1]?.headers.has('X-Operator-Id')).toBe(false);
  });

  it('未注入完整配置时在发网前失败', async (): Promise<void> => {
    installRuntimeConfig({ ...config, pageMetadataBaseUrl: '' });
    const fetchImpl = vi.fn<typeof fetch>();
    const client = createPageAssetsClient({ fetchImpl });
    await expect(client.listPages()).rejects.toMatchObject({
      code: 'DQE_CONFIG_ERROR',
      message: '集成应用未注入运行配置',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('精确修订只能命中当前修订，不伪造历史读取', async (): Promise<void> => {
    installRuntimeConfig(config);
    const client = createPageAssetsClient({
      fetchImpl: async (input): Promise<Response> =>
        String(input).includes('?')
          ? Response.json({ retCode: '0', page_metadata_list: [providerRevision], total: 1 })
          : Response.json(providerRevision),
    });
    await expect(client.getRevision('report', 'rev-1')).resolves.toMatchObject({
      revisionId: 'rev-1',
    });
    await expect(client.getRevision('report', 'old-rev')).rejects.toMatchObject({
      code: 'REVISION_NOT_FOUND',
      status: 404,
    });
  });

  it('HTTP 401 与鉴权失败码触发 requestLogin，CommonRsp 业务失败保留返回码', async (): Promise<void> => {
    installRuntimeConfig(config);
    const requestLogin = vi.fn();
    const unauthorized = createPageAssetsClient({
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('unauthorized', { status: 401 })),
      requestLogin,
    });
    await expect(unauthorized.listPages()).rejects.toMatchObject({
      code: 'DQE_AUTH_REQUIRED',
      message: expect.stringContaining('需要登录'),
    });
    expect(requestLogin).toHaveBeenCalledTimes(1);

    const authCodeFailed = createPageAssetsClient({
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ retCode: 'UNAUTHENTICATED', retDesc: '登录已过期' })),
      requestLogin,
    });
    await expect(authCodeFailed.listPages()).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
      message: '登录已过期',
    });
    expect(requestLogin).toHaveBeenCalledTimes(2);

    const failed = createPageAssetsClient({
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ retCode: 'E42', retDesc: '服务拒绝' })),
      requestLogin,
    });
    await expect(failed.listPages()).rejects.toMatchObject({ code: 'E42', message: '服务拒绝' });
    expect(requestLogin).toHaveBeenCalledTimes(2);
  });
});

it('rejects malformed CommonRsp and sends an explicit resource ID without rediscovering latest', async (): Promise<void> => {
  installRuntimeConfig(config);
  const malformed = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> => Response.json({ ...providerRevision, retCode: 0 }),
  });
  await expect(malformed.getLatest('report')).rejects.toMatchObject({
    code: 'PAGE_ASSETS_RESPONSE_ERROR',
  });
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ...providerRevision, page_metadata_id: 'metadata-exact' }));
  const client = createPageAssetsClient({ fetchImpl });
  await client.saveRevision('report', {
    ...command,
    baseRevisionId: 'rev-0',
    resourceId: 'metadata-exact',
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(String(fetchImpl.mock.calls[0][0])).toContain('/user-page-metadata/metadata-exact');
  expect(fetchImpl.mock.calls[0][1]?.method).toBe('PUT');
});

it.each([
  ['resource', { page_metadata_id: 'other-resource' }],
  ['page', { page_id: 'other-page' }],
  ['document', { page_metadata_definition: JSON.stringify({ ...document, id: 'other-page' }) }],
])(
  'rejects mismatched %s identity from current detail and update receipts',
  async (_field, mismatch): Promise<void> => {
    installRuntimeConfig(config);
    const fetchImpl = vi.fn<typeof fetch>(async (input): Promise<Response> =>
      String(input).includes('?')
        ? Response.json({ retCode: '0', page_metadata_list: [providerRevision], total: 1 })
        : Response.json({ ...providerRevision, ...mismatch }),
    );
    const client = createPageAssetsClient({ fetchImpl });
    await expect(client.getLatest('report')).rejects.toMatchObject({
      code: 'PAGE_ASSETS_RESPONSE_ERROR',
    });
    await expect(
      client.saveRevision('report', {
        ...command,
        baseRevisionId: 'rev-0',
        resourceId: 'metadata-1',
      }),
    ).rejects.toMatchObject({ code: 'PAGE_ASSETS_RESPONSE_ERROR' });
  },
);

it.each([
  { page_id: 'other-page' },
  { page_metadata_definition: JSON.stringify({ ...document, id: 'other-page' }) },
])('rejects wrong-page creation receipts', async (mismatch): Promise<void> => {
  installRuntimeConfig(config);
  const client = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> => Response.json({ ...providerRevision, ...mismatch }),
  });
  await expect(client.saveRevision('report', command)).rejects.toMatchObject({
    code: 'PAGE_ASSETS_RESPONSE_ERROR',
  });
});

it('keeps a mismatched HTTP success unknown and prevents resubmission through the workbench', async (): Promise<void> => {
  installRuntimeConfig(config);
  const page = {
    schemaVersion: '6.5',
    layout: 'report',
    id: 'report',
    dataSources: {},
    sections: [
      {
        id: 's',
        title: 's',
        container: 'panel',
        components: [
          { id: 't', type: 'text', layout: { span: 12 }, props: { title: '标题', body: '正文' } },
        ],
      },
    ],
  };
  const fetchImpl = vi.fn<typeof fetch>(async (input, init): Promise<Response> => {
    if (String(input).includes('?')) {
      return Response.json({ retCode: '0', page_metadata_list: [providerRevision], total: 1 });
    }
    return Response.json({
      ...providerRevision,
      page_metadata_definition: JSON.stringify(page),
      page_metadata_id: init?.method === 'PUT' ? 'wrong-resource' : 'metadata-1',
    });
  });
  const client = createPageAssetsClient({ fetchImpl });
  const coordinator = createAuthoringCoordinator({
    port: { ...client, capabilities: confirmedPageAssetCapabilities },
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'operator-1', workspaceId: 'ws-1' }),
    operationId: (): string => 'save-1',
  });
  await coordinator.load('report');
  await expect(coordinator.save()).resolves.toMatchObject({ status: 'unknown' });
  await coordinator.save();
  expect(fetchImpl.mock.calls.filter(([, init]): boolean => init?.method === 'PUT')).toHaveLength(1);
  expect(coordinator.snapshot().ref?.resourceId).toBe('metadata-1');
  expect(coordinator.snapshot().draft?.pageDocument).toEqual(page);
  coordinator.dispose();
});

describe('页面资产读取与写入回执', (): void => {
  const normalized = normalizePageDocument(documentFixture);
  if (!normalized.ok) {
    throw new Error('缺少修订样本');
  }
  const page = normalized.document;
  const asset = { pageId: page.id, resourceId: 'metadata-1' };
  const record = {
    ...providerRevision,
    page_id: page.id,
    page_metadata_definition: page,
    is_draft: true,
  };
  const current = { kind: 'existing', asset, revisionId: 'rev-0' } as const;
  const create = { kind: 'new', pageId: page.id } as const;
  const existing = { target: current, document: page, intent: 'saveDraft' } as const;

  function reply(payload: object): ReturnType<typeof createPageAssetsClient> {
    return createPageAssetsClient({
      readConfig: (): typeof config => config,
      fetchImpl: async (): Promise<Response> => Response.json({ retCode: '0', ...payload }),
    });
  }

  it('列表字段只接收完整集合，按标签、名称和标识解析并去重', async (): Promise<void> => {
    const valid = {
      metrics: [' 收入 ', { label: '收入' }, { name: '成本' }],
      dimensions: [{ id: '城市' }],
    };
    const supported = [
      valid,
      null,
      [],
      { ...valid, metrics: false },
      { ...valid, dimensions: [null] },
      { ...valid, metrics: [' '] },
    ];
    const pageMetadataList = supported.map((fields, i): object => ({
      ...record,
      page_metadata_id: String(i),
      supported_fields: JSON.stringify(fields),
    }));
    const service = reply({ page_metadata_list: pageMetadataList, total: supported.length });
    const list = await service.list({ page: 1, pageSize: 10 });
    expect(list.items[0].supportedFields).toEqual({
      metrics: ['收入', '成本'],
      dimensions: ['城市'],
    });
    for (const other of list.items.slice(1)) {
      expect(other.supportedFields).toBeNull();
    }
    expect(
      await reply({ total: -1, page_metadata_list: pageMetadataList }).list({
        page: 1,
        pageSize: 10,
      }),
    ).toMatchObject({ total: pageMetadataList.length });
  });

  it('目录同页多记录时兼容列表仅显示最新修订，精确读取须先选择具体记录', async (): Promise<void> => {
    const newer = { ...record, revision_number: 2, revision_id: 'rev-2', is_draft: false };
    const service = reply({ page_metadata_list: [record, newer, record], total: 3 });
    const list = await service.listPages();
    expect(list.pages).toMatchObject([
      {
        pageId: page.id,
        publishedRevision: { revisionId: 'rev-2' },
        latestRevision: { revisionId: 'rev-2' },
      },
    ]);
    await expect(service.resolve(page.id)).rejects.toMatchObject({ code: 'AMBIGUOUS_RESOURCE' });
    await expect(service.resolve('absent')).rejects.toMatchObject({ code: 'PAGE_NOT_FOUND' });
  });

  it('草稿历史必须与资源和正整数版本匹配，缺失审计字段不从其他记录借用', async (): Promise<void> => {
    const row = { page_metadata_id: asset.resourceId, history_id: 'h1', draft_version: 1 };
    const full = {
      ...row,
      history_id: 'h2',
      draft_version: 2,
      created_by: 'author',
      created_at: '2026-12-10',
      comment: '修正',
      description: '说明',
    };
    expect(await reply({ history_list: [row, full] }).history(asset)).toMatchObject([
      {
        historyId: 'h1',
        draftVersion: 1,
        createdBy: '',
        comment: '',
        description: '',
      },
      {
        historyId: 'h2',
        createdBy: 'author',
        createdAt: '2026-12-10',
        comment: '修正',
        description: '说明',
      },
    ]);
    expect(await reply({ history_list: null }).history(asset)).toEqual([]);
    expect(await reply({ history_list: [{ ...row, draft_version: 0 }] }).history(asset)).toMatchObject([
      { historyId: 'h1', draftVersion: 0 },
    ]);
    for (const historyList of [
      'invalid',
      [{ ...row, draft_version: -1 }],
      [{ ...row, page_metadata_id: 'other' }],
    ]) {
      await expect(reply({ history_list: historyList }).history(asset)).rejects.toMatchObject({
        code: 'PAGE_ASSETS_RESPONSE_ERROR',
      });
    }
  });

  it.each([
    { revision_number: 1.5 },
    { page_metadata_definition: [] },
    { page_metadata_definition: '{' },
    { page_metadata_id: 'other' },
  ])('损坏的修订不能成为当前页面或被当作已保存（样本 %#）', async (patch): Promise<void> => {
    const service = reply({ ...record, ...patch });
    await expect(service.read(asset)).rejects.toMatchObject({ code: 'PAGE_ASSETS_RESPONSE_ERROR' });
    await expect(service.save(existing)).resolves.toMatchObject({ status: 'unknown' });
  });

  it('读取仍拒绝缺失文档或空 revision_id，保存回执缺失时复用提交内容与基线修订', async (): Promise<void> => {
    for (const patch of [{ revision_id: '' }, { page_metadata_definition: null }]) {
      const service = reply({ ...record, ...patch });
      await expect(service.read(asset)).rejects.toMatchObject({ code: 'PAGE_ASSETS_RESPONSE_ERROR' });
      const saved = await service.save(existing);
      expect(saved).toMatchObject({
        status: 'confirmed',
        value: {
          pageId: asset.pageId,
          resourceId: asset.resourceId,
          document: existing.document,
        },
      });
    }
  });

  it('投递前拒绝无基线、非法版本和向新目标直接发布', async (): Promise<void> => {
    const fetchImpl = vi.fn<typeof fetch>();
    const service = createPageAssetsClient({ fetchImpl, readConfig: (): typeof config => config });
    const invalid = { status: 'rejected', code: 'INVALID_REQUEST' };
    expect(
      await service.save({ ...existing, target: { ...current, revisionId: '' } }),
    ).toMatchObject(invalid);
    expect(await service.save({ ...existing, target: create, intent: 'publish' })).toMatchObject(
      invalid,
    );
    expect(await service.save({ ...existing, document: { ...page, sections: [] } })).toMatchObject(
      invalid,
    );
    expect(await service.restore({ asset, draftVersion: -1 })).toMatchObject(invalid);
    expect(await service.remove({ ...asset, resourceId: '' })).toMatchObject(invalid);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'UNAUTHENTICATED'],
    [403, 'FORBIDDEN'],
    [404, 'REVISION_NOT_FOUND'],
    [409, 'REVISION_CONFLICT'],
    [400, 'INVALID_REQUEST'],
  ] as const)('明确拒绝 HTTP %s 不混同于写入结果未知', async (status, code): Promise<void> => {
    const fetchImpl = vi.fn<typeof fetch>(
      async (): Promise<Response> => new Response(null, { status }),
    );
    const service = createPageAssetsClient({ fetchImpl, readConfig: (): typeof config => config });
    expect(await service.save(existing)).toMatchObject({ status: 'rejected', code });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('空回执或非标准异常不导致自动再投递，配置缺失则在本地拒绝', async (): Promise<void> => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(null))
      .mockRejectedValueOnce('断开');
    const service = createPageAssetsClient({ fetchImpl, readConfig: (): typeof config => config });
    expect(await service.save(existing)).toMatchObject({ status: 'unknown' });
    expect(await service.save(existing)).toMatchObject({ status: 'unknown' });
    const unavailable = createPageAssetsClient({ fetchImpl, readConfig: (): null => null });
    expect(await unavailable.save(existing)).toMatchObject({
      status: 'rejected',
      code: 'CONFIG_UNAVAILABLE',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('read 使用 query-page-metadata-for-edit 且正确剥离尾部 /user-page-metadata，list 透传 layout 参数', async (): Promise<void> => {
    const urls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input): Promise<Response> => {
      const target = String(input);
      urls.push(target);
      if (target.includes('query-page-metadata-for-edit')) {
        return Response.json(record);
      }
      return Response.json({ retCode: 'CBC.0000', page_metadata_list: [record], total: 1 });
    });
    const service = createPageAssetsClient({
      fetchImpl,
      readConfig: (): typeof config => config,
    });
    await service.list({ page: 1, pageSize: 20, state: 'draft', layout: 'dashboard' });
    await service.read(asset);

    const suffixedService = createPageAssetsClient({
      fetchImpl,
      readConfig: (): typeof config => ({
        ...config,
        pageMetadataBaseUrl: 'https://pages.example/v1/user-page-metadata/',
      }),
    });
    await suffixedService.read(asset);

    expect(urls).toEqual([
      `${config.pageMetadataBaseUrl}user-page-metadata?pageNo=1&pageSize=20&needDefinition=false&isDraft=true&layout=dashboard`,
      `${config.pageMetadataBaseUrl}query-page-metadata-for-edit?page_metadata_id=metadata-1`,
      'https://pages.example/v1/query-page-metadata-for-edit?page_metadata_id=metadata-1',
    ]);
  });

  it('支持仅按 resourceId 读取并自动回填 layout 与 pageId，写入时 layout 与 definition 平级且不在 definition 内部', async (): Promise<void> => {
    const dashboardDoc = { ...page, layout: 'dashboard' as const };
    const { layout: _stripped, ...definitionWithoutLayout } = dashboardDoc;
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init): Promise<Response> => {
      if (init?.method === 'PUT') {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(parsed);
        return Response.json({
          ...record,
          layout: parsed.layout,
          page_metadata_definition: JSON.stringify(parsed.page_metadata_definition),
        });
      }
      if (String(input).includes('query-page-metadata-for-edit')) {
        return Response.json({
          ...record,
          page_metadata_definition: JSON.stringify(definitionWithoutLayout),
        });
      }
      return Response.json({ retCode: 'CBC.0000', page_metadata_list: [record], total: 1 });
    });
    const service = createPageAssetsClient({
      fetchImpl,
      readConfig: (): typeof config => config,
    });

    // list defaults to layout=dashboard even when layout option is omitted.
    await service.list({ page: 1, pageSize: 20 });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('layout=dashboard');

    // read by resourceId alone succeeds and restores dashboard layout when omitted in definition.
    const loaded = await service.read({ resourceId: asset.resourceId });
    expect(loaded.pageId).toBe(page.id);
    expect(loaded.document.layout).toBe('dashboard');

    // save sends top-level layout=dashboard and removes layout from page_metadata_definition.
    const saved = await service.save({
      target: current,
      document: dashboardDoc,
      intent: 'saveDraft',
    });
    expect(saved).toMatchObject({
      status: 'confirmed',
      value: { document: { layout: 'dashboard' } },
    });
    expect(bodies[0]?.layout).toBe('dashboard');
    expect('layout' in (bodies[0]?.page_metadata_definition as Record<string, unknown>)).toBe(false);
  });

  describe('工作台资产端口', (): void => {
    afterEach((): void => {
      vi.restoreAllMocks();
    });

    function start(): ReturnType<typeof createPageAssetServices> & {
      read: ReturnType<typeof vi.fn>;
      fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
      readConfig: ReturnType<typeof vi.fn<() => typeof config | null>>;
    } {
      const read = vi.fn().mockResolvedValue(null);
      vi.spyOn(storage, 'createIndexedAuthoringStorage').mockReturnValue({ read, write: vi.fn() });
      const fetchImpl = vi.fn<typeof fetch>(async (): Promise<Response> => Response.json(record));
      const readConfig = vi.fn((): typeof config | null => config);
      const services = createPageAssetServices({ fetchImpl, readConfig });
      return { ...services, read, fetchImpl, readConfig };
    }

    it.each(['sending', 'unknown'])(
      '存在 %s 中的管理操作时拦截当前资源，不二次投递',
      async (status): Promise<void> => {
        const { pageAssets, fetchImpl, read } = start();
        read.mockResolvedValueOnce({ version: 1, value: { status } });
        expect(await pageAssets.save(existing)).toMatchObject({ status: 'unknown' });
        expect(read).toHaveBeenCalledWith(
          expect.objectContaining({
            ...asset,
            channel: 'management',
            actorId: config.operatorId,
            workspaceId: config.workspaceId,
          }),
        );
        expect(fetchImpl).not.toHaveBeenCalled();
      },
    );

    it('配置缺失或不能核实本地记录时不投递', async (): Promise<void> => {
      const { pageAssets, readConfig, fetchImpl, read } = start();
      readConfig.mockReturnValueOnce(null);
      expect(await pageAssets.save(existing)).toMatchObject({
        status: 'rejected',
        code: 'CONFIG_UNAVAILABLE',
      });
      expect(read).not.toHaveBeenCalled();
      read.mockRejectedValueOnce(new Error('记录不可用'));
      expect(await pageAssets.save(existing)).toMatchObject({
        status: 'rejected',
        code: 'STORAGE_UNAVAILABLE',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('指定资源直接获取修订，省略时先解析目录，不能以当前内容代替历史', async (): Promise<void> => {
      const { pageAuthoringPort, fetchImpl } = start();
      const ref = { ...asset, revisionId: 'rev-1' };
      expect(await pageAuthoringPort.getLatest(page.id, undefined, asset.resourceId)).toMatchObject(
        ref,
      );
      expect(fetchImpl).toHaveBeenCalledOnce();
      fetchImpl.mockResolvedValueOnce(
        Response.json({ retCode: '0', page_metadata_list: [record] }),
      );
      expect(await pageAuthoringPort.getRevision(page.id, 'rev-1')).toMatchObject(ref);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      await expect(
        pageAuthoringPort.getRevision(page.id, 'rev-0', undefined, asset.resourceId),
      ).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' });
    });

    it('新建可保存草稿，直接发布会拒绝，存量目标回执保留同一修订也视为成功', async (): Promise<void> => {
      const { pageAuthoringPort, fetchImpl, read } = start();
      const draft = { ...command, document: page };
      await expect(
        pageAuthoringPort.saveRevision(page.id, { ...draft, isDraft: false }),
      ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(await pageAuthoringPort.saveRevision(page.id, draft)).toMatchObject({
        ...asset,
        isDraft: true,
      });
      expect(read).not.toHaveBeenCalled();
      fetchImpl.mockResolvedValueOnce(
        Response.json({ retCode: '0', page_metadata_list: [record], total: 1 }),
      );
      const edit = { ...draft, baseRevisionId: 'rev-0' };
      expect(await pageAuthoringPort.saveRevision(page.id, edit)).toMatchObject({
        ...asset,
        revisionId: 'rev-1',
      });
      expect(
        await pageAuthoringPort.saveRevision(page.id, {
          ...edit,
          resourceId: asset.resourceId,
          baseRevisionId: 'rev-1',
        }),
      ).toMatchObject({ ...asset, revisionId: 'rev-1' });
      expect(read).toHaveBeenCalledTimes(2);
    });
  });
});
