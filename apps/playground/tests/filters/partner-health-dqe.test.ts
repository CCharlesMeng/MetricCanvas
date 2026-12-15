// 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePage, type PageDocument } from '@metriccanvas/page';
import {
  type DqeRequestBody,
  type QueryDataSourceFieldDefinition,
  type JsonValue,
  isQueryDataSource,
} from '@metriccanvas/page/internal';
import { createPageDataExecutor } from '../../../../packages/data-execution/src/execute';
import {
  type createPlaygroundDqeGateway,
  installLocalDevRuntimeConfig,
  installRuntimeConfig,
} from '../../src/lib/runtime-config';
import { scenarioEnvironment } from '../../src/lib/scenario-environment';
import { pageExternalInputs } from '../../fixtures/preview-inputs';
import { createPartnerHealthUnionPreview } from '../../fixtures/organization-union/gateway';
import { type DqeReceipt, requireFixture } from '../fixture-values';

const { transport } = vi.hoisted((): { transport: ReturnType<typeof vi.fn<typeof fetch>> } => ({
  transport: vi.fn<typeof fetch>(),
}));
vi.mock(
  '../../src/lib/services',
  async (): Promise<{ dataGateway: ReturnType<typeof createPlaygroundDqeGateway> }> => {
    const { createPlaygroundDqeGateway } = await import('../../src/lib/runtime-config');
    return { dataGateway: createPlaygroundDqeGateway(transport) };
  },
);

const document: PageDocument = JSON.parse(
  readFileSync('tests/fixtures/partner-health/page-20261102.json', 'utf8'),
);
const parsed = parsePage(document);
if (!parsed.ok) {
  throw new Error(JSON.stringify(parsed.errors));
}
const endpoint = '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';
const queryCases = Object.entries(parsed.page.dataSources).flatMap(
  ([id, definition]): Array<{
    id: string;
    body: DqeRequestBody;
    fields: Record<string, QueryDataSourceFieldDefinition>;
  }> => {
    if (!isQueryDataSource(definition)) {
      return [];
    }
    const query = definition.source.query;
    const branches = query.body
      ? { default: { body: query.body } }
      : requireFixture(query.queryModes, '查询模式').cases;
    return Object.entries(branches).map(
      ([mode, branch]): {
        id: string;
        body: DqeRequestBody;
        fields: Record<string, QueryDataSourceFieldDefinition>;
      } => ({
        id: `${id}/${mode}`,
        body: branch.body,
        fields: definition.fields,
      }),
    );
  },
);

beforeEach((): void => {
  installLocalDevRuntimeConfig();
  transport.mockReset();
  transport.mockResolvedValue(
    Response.json({
      retCode: 'CBC.0000',
      results: [{ code: 'SUCCESS', data: [], total_count: 0 }],
    }),
  );
});
afterEach((): void => installRuntimeConfig(null));

describe('伙伴健康度使用共享DQE传输', (): void => {
  it.each(queryCases)(
    '$id发送标准对象execute请求，空结果不回填演示行',
    async ({ body, fields }): Promise<void> => {
      const { dataGateway } = scenarioEnvironment('partner-health');
      const result = await dataGateway.fetchData({
        language: 'dqe',
        body,
        fieldMappings: fields,
        filterValues: [],
      });
      expect(transport).toHaveBeenCalledTimes(1);
      const [url, init] = transport.mock.calls[0];
      expect(url).toBe(endpoint);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        dsl_list: body.dsl_list.map(
          (
            query,
          ): {
            filter: string | number | boolean | JsonValue[] | { [key: string]: JsonValue };
          } => ({
            ...query,
            filter: query.filter ?? { fields: [] },
          }),
        ),
      });
      expect(result.rows).toEqual([]);
    },
  );

  it('伙伴健康度不再注册模拟输入，传输失败向页面报告', async (): Promise<void> => {
    expect(pageExternalInputs('partner-health')).toBeUndefined();
    transport.mockRejectedValue(new Error('DQE unavailable'));
    const definition = queryCases[0];
    await expect(
      scenarioEnvironment('partner-health').dataGateway.fetchData({
        language: 'dqe',
        body: definition.body,
        fieldMappings: definition.fields,
        filterValues: [],
      }),
    ).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('完整页面默认条件通过批量execute，保持空结果且不修改输入', async (): Promise<void> => {
    expect(queryCases).toHaveLength(35);
    const before = structuredClone(document);
    transport.mockImplementation(async (_input, init): Promise<Response> => {
      const body: { dsl_list: unknown[] } = JSON.parse(String(init?.body));
      return Response.json({
        retCode: 'CBC.0000',
        results: body.dsl_list.map(
          (): DqeReceipt<never> => ({ code: 'SUCCESS', data: [], total_count: 0 }),
        ),
      });
    });
    const candidates = createPartnerHealthUnionPreview().dataGateway;
    const gateway = {
      ...scenarioEnvironment('partner-health').dataGateway,
      fetchDimensionValues: candidates.fetchDimensionValues,
      fetchFilterCandidates: candidates.fetchFilterCandidates,
    };
    const output = await createPageDataExecutor({ gateway }).execute(document);
    expect(transport.mock.calls.length).toBeGreaterThan(0);
    expect(transport.mock.calls.every(([url]): boolean => url === endpoint)).toBe(true);
    expect(document).toEqual(before);
    expect(output.dataSources['voice-closure-score-region'].source).toMatchObject({
      initial: { rows: [], totalCount: 0 },
    });
    expect(output.dataSources['customer-eval-score-region'].source).toMatchObject({
      initial: { rows: [], totalCount: 0 },
    });
  });
});
