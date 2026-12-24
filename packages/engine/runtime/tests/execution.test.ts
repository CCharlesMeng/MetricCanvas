import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi, describe } from 'vitest';
import { parsePage, type Page, validate } from '@metriccanvas/page';
import {
  type ExecutionBootstrap,
  createFilterState,
  initializePageParams,
  loadExecution,
  orchestrate,
  prepareExecution,
  type ExecutionRequest,
} from '../src';
import {
  declaredPaginationLimit,
  type EffectiveQuery,
  type Row,
} from '@metriccanvas/page/internal';
import { type PageDataSnapshots } from '../src/orchestrator';
import { type DataGateway } from '../src/ports';
import inlineParams from '../../../page/fixtures/contract-valid/inline-params-page.json';
import inlineReportDocument from '../../../page/fixtures/contract-valid/inline-report.json';
import mixedPageDocument from '../../../page/fixtures/contract-valid/mixed-page.json';
import queryDashboardDocument from '../../../page/fixtures/contract-valid/query-dashboard.json';
import tokensReportDocument from '../../../../pages/business/report/tokens/tokens-report.json';
import { type FixtureBatch, requiredFixture } from './required-fixture';

type ExecutionEntry = [
  string,
  FixtureBatch<{ region: string; gmv: number }> & { status: string; conditionKey: string },
];

describe('execution', (): void => {
  const fixtures: { cases: Array<{ id: string; steps: ArchivedStep<CaseId>[] }> } = JSON.parse(
    readFileSync('packages/engine/runtime/tests/fixtures/t04-contract-examples.json', 'utf8'),
  );
  type CaseId =
    | 'execute-success'
    | 'execute-partial'
    | 'execute-empty'
    | 'execute-missing-source'
    | 'execute-wrong-conditions'
    | 'execute-no-access';
  type DraftTarget = Extract<ExecutionRequest['target'], { kind: 'draft' }>;
  interface AccessDenial {
    status: 'rejected';
    code: 'NO_ACCESS_SCOPE';
    retryable: false;
    requestId: string;
  }
  interface ArchivedDocument {
    schemaVersion: string;
    sections: Array<{
      components: Array<{
        props: { rows: Array<{ showDefinition?: boolean; label: string; valueField: string }> };
      }>;
    }>;
    dataSources: {
      gmv: {
        fields: Record<string, { queryField: string; type: string; role: string }>;
        source: {
          query: { body: { dsl_list: Array<{ output_metrics: string[]; output_dims: string[] }> } };
        };
      };
    };
    filters?: Array<{ id: string; type: 'dimension'; dimension: string; urlParams: boolean }>;
  }
  interface ArchivedSource {
    status: 'success' | 'error';
    conditionKey?: string;
    error?: { code: string; message?: string; retryable?: boolean };
    rowFormat?: 'query';
    rows?: Row[];
  }
  interface ArchivedResponse {
    status: 'success' | 'partial' | 'error';
    operationId: string;
    target: ExecutionRequest['target'];
    conditionKey?: string;
    document: ArchivedDocument;
    dataSources: Record<string, ArchivedSource>;
    filterValues: Record<string, { type: string; dimension: string; values: string[] }>;
    appliedInputs: ExecutionRequest['explicitInputs'];
  }
  interface ArchivedStep<Id extends CaseId> {
    request: ExecutionRequest;
    response: Id extends 'execute-no-access' ? AccessDenial : ArchivedResponse;
    expected: Id extends 'execute-success' | 'execute-empty' | 'execute-partial'
      ? { decision: 'accept'; snapshots: Record<string, 'ready' | 'error' | 'empty'> }
      : { decision: 'reject'; replaceCanvas: false };
  }

  const scenario = <Id extends CaseId>(id: Id): ArchivedStep<Id> => {
    const input = requiredFixture(
      fixtures.cases.find((entry): boolean => entry.id === id),
      id,
    );
    const step = structuredClone(requiredFixture(input.steps[0], id)) as ArchivedStep<Id>;
    // Archived T04 examples retain their original version; current execution uses the supported compatibility version.
    if ('document' in step.response) {
      step.response.document.schemaVersion = '6.5';
    }
    return step;
  };
  const flush = (): Promise<unknown> => new Promise((r): NodeJS.Timeout => setTimeout(r, 0));
  it('accepts an executable snapshot whose document understates a used capability', (): void => {
    const { request, response } = scenario('execute-success');
    response.document.sections[0].components[0].props.rows[0].showDefinition = false;
    expect(parsePage(response.document).ok).toBe(false);
    expect(prepareExecution(request, response).document).toEqual(response.document);
  });

  for (const id of [
    'execute-success',
    'execute-partial',
    'execute-empty',
    'execute-missing-source',
    'execute-wrong-conditions',
    'execute-no-access',
  ] as const) {
    it(`消费T04 ${id}`, async (): Promise<void> => {
      const { request, response, expected } = scenario(id);
      if (expected.decision === 'reject') {
        expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow();
        return;
      }
      const bootstrap = prepareExecution(request, response);
      const parsed = parsePage(bootstrap.document);
      if (!parsed.ok) {
        throw new Error('invalid fixture');
      }
      const gateway = { fetchData: vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] })) };
      const stream = orchestrate(
        parsed.page,
        gateway,
        createFilterState(bootstrap.filters),
        undefined,
        bootstrap,
      );
      let snapshots: PageDataSnapshots = new Map();
      const stop = stream.subscribe((s): void => {
        snapshots = s;
      });
      await flush();
      expect(gateway.fetchData).not.toHaveBeenCalled();
      for (const [source, status] of Object.entries(expected.snapshots)) {
        expect(snapshots.get(source)?.status).toBe(status);
      }
      stop();
    });
  }
  it.each(['target', 'operationId', 'conditionKey', 'rows-error', 'status', 'extra-source'])(
    '拒绝%s错配，不能成为可渲染输入',
    (field): void => {
      const { request, response } = scenario('execute-success');
      if (field === 'target') {
        (response.target as DraftTarget).ref.revisionId = 'latest';
      }
      if (field === 'operationId') {
        response.operationId = 'other';
      }
      if (field === 'conditionKey') {
        delete response.conditionKey;
      }
      if (field === 'rows-error') {
        response.dataSources.gmv.error = { code: 'DQE_TIMEOUT' };
      }
      if (field === 'status') {
        response.status = 'partial';
      }
      if (field === 'extra-source') {
        response.dataSources.extra = response.dataSources.gmv;
      }
      expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow(
        expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
      );
    },
  );
  it('raw queryField映射保留缺失数值，维度失败及全失败沿用快照错误，原文不变', (): void => {
    const { request, response } = scenario('execute-success');
    response.document.dataSources.gmv.fields.gmv.queryField = 'income';
    requiredFixture(
      response.document.dataSources.gmv.source.query.body,
      'query body',
    ).dsl_list[0].output_metrics = ['income'];
    response.dataSources.gmv.rowFormat = 'query';
    response.dataSources.gmv.rows = [{ income: 42 }];
    const original = JSON.stringify(response);
    expect(prepareExecution(request, response).snapshots.get('gmv')).toMatchObject({
      status: 'ready',
      rows: [{ gmv: 42 }],
    });
    expect(JSON.stringify(response)).toBe(original);
    response.dataSources.gmv.rows = [{}];
    expect(prepareExecution(request, response).snapshots.get('gmv')).toMatchObject({
      status: 'ready',
      rows: [{ gmv: null }],
    });
    response.document.dataSources.gmv.fields.region = {
      type: 'string',
      role: 'dimension',
      queryField: 'region',
    };
    requiredFixture(
      response.document.dataSources.gmv.source.query.body,
      'query body',
    ).dsl_list[0].output_dims = ['region'];
    expect(prepareExecution(request, response).snapshots.get('gmv')).toMatchObject({
      status: 'error',
      error: { code: 'DQE_FIELD_MAPPING_ERROR' },
    });
    response.status = 'error';
    for (const key of Object.keys(response.dataSources)) {
      response.dataSources[key] = {
        status: 'error',
        conditionKey: response.conditionKey,
        error: { code: 'DQE_TIMEOUT', message: 'private values must not surface' },
      };
    }
    const b = prepareExecution(request, response);
    expect(
      [...b.snapshots.values()].every(
        (s): s is Extract<typeof s, { status: 'error' }> => s.status === 'error',
      ),
    ).toBe(true);
    expect(JSON.stringify([...b.snapshots.values()])).not.toContain('private');
  });
  it('能力缺席和无权限失败关闭；取消忽略迟到服务回执', async (): Promise<void> => {
    const { request, response } = scenario('execute-success');
    await expect(loadExecution(request)).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
    await expect(
      loadExecution(request, {
        execute: async (): Promise<AccessDenial> => scenario('execute-no-access').response,
      }),
    ).rejects.toMatchObject({ code: 'NO_ACCESS_SCOPE' });
    const c = new AbortController();
    let resolve!: (v: unknown) => void;
    const promise = loadExecution(
      request,
      {
        execute: (): Promise<unknown> =>
          new Promise((r): void => {
            resolve = r;
          }),
      },
      c.signal,
    );
    c.abort();
    resolve(response);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
  const dimensionDocument =
    (): typeof import('../../../page/fixtures/contract-valid/dimension-params-page.json') =>
      JSON.parse(
        readFileSync('packages/page/fixtures/contract-valid/dimension-params-page.json', 'utf8'),
      );
  it.each(['explicit', 'history', 'default', 'permission-fallback'])(
    '权威%s取值被原样消费，不在浏览器重判权限/默认优先级',
    async (origin): Promise<void> => {
      // 外部边界固定回执：只验证消费，不在替身实现提取或权限算法。
      const document = dimensionDocument();
      let actual: string[];
      if (origin === 'explicit') {
        actual = ['EU'];
      } else if (origin === 'history') {
        actual = ['NA'];
      } else if (origin === 'default') {
        actual = ['APAC'];
      } else {
        actual = ['ALLOWED'];
      }
      const request: ExecutionRequest = {
        target: {
          kind: 'draft',
          ref: { pageId: document.id, revisionId: 'r1', resourceId: 'metadata' },
        },
        operationId: 'operation',
        explicitInputs: { regions: ['FORBIDDEN'] },
      };
      const response = {
        status: 'success',
        target: request.target,
        operationId: request.operationId,
        executionId: 'execution',
        conditionKey: 'conditions',
        document,
        appliedInputs: { regions: actual, heading: 'Actual' },
        filterValues: {
          'region-filter': { type: 'dimension', dimension: 'region', values: actual },
        },
        dataSources: Object.fromEntries(
          Object.keys(document.dataSources).map((id): ExecutionEntry => [
            id,
            {
              status: 'success',
              rows: [{ region: actual[0], gmv: 1 }],
              totalCount: 1,
              conditionKey: 'conditions',
            },
          ]),
        ),
      };
      const bootstrap = prepareExecution(request, response);
      const parsed = parsePage(document, { textValues: { values: bootstrap.params } });
      if (!parsed.ok) {
        throw new Error('invalid');
      }
      const page = initializePageParams(parsed.page, bootstrap.params);
      const state = createFilterState(bootstrap.filters);
      const calls: EffectiveQuery[] = [];
      const stop = orchestrate(
        page,
        {
          fetchData: async (q): Promise<FixtureBatch<never>> => {
            calls.push(q);
            return { rows: [], totalCount: 0 };
          },
        },
        state,
        undefined,
        bootstrap,
      ).subscribe((): void => {});
      await flush();
      expect(calls).toHaveLength(0);
      expect(bootstrap.params.get('regions')).toEqual(actual);
      state.write('region-filter', { type: 'dimension', dimension: 'region', values: ['NEXT'] });
      await flush();
      expect(calls).toHaveLength(1);
      const filter = calls[0]?.filterValues[0];
      if (!filter || !('values' in filter)) {
        throw new Error('Expected a dimension filter on the first execution');
      }
      expect(filter.values).toEqual(['NEXT']);
      state.write('region-filter', null);
      await flush();
      expect(calls.at(-1)?.filterValues).toEqual([]);
      expect(bootstrap.params.get('regions')).toEqual(actual);
      stop();
      const mismatch = structuredClone(response);
      mismatch.filterValues['region-filter'].values = ['OTHER'];
      expect((): ExecutionBootstrap => prepareExecution(request, mismatch)).toThrow(
        expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
      );
    },
  );
  it.each(['candidate', 'template'] as const)('%s精确目标须包含来源修订且与实际页面一致', (kind): void => {
    const { request, response } = scenario('execute-success');
    const source = (request.target as DraftTarget).ref;
    request.target =
      kind === 'candidate'
        ? { kind, ref: { candidateId: 'candidate', candidateVersion: 'v1', source } }
        : { kind, ref: { templateId: 'template', templateRevisionId: 'v1', source } };
    response.target = structuredClone(request.target);
    expect(prepareExecution(request, response).target).toEqual(request.target);
    delete (request.target.ref as Partial<typeof request.target.ref>).source;
    expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow(
      expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
    );
  });
  it('当前条件变化时不复用执行初始行，改走网关', async (): Promise<void> => {
    const { request, response } = scenario('execute-success');
    const bootstrap = prepareExecution(request, response);
    const parsed = parsePage(bootstrap.document);
    if (!parsed.ok) {
      throw new Error('invalid');
    }
    const gateway = { fetchData: vi.fn(async (): Promise<{ rows: never[] }> => ({ rows: [] })) };
    const filters = createFilterState(
      new Map([
        ['changed', { type: 'dimension' as const, dimension: 'region', values: ['different'] }],
      ]),
    );
    const stop = orchestrate(parsed.page, gateway, filters, undefined, bootstrap).subscribe(
      (): void => {},
    );
    await flush();
    expect(gateway.fetchData).toHaveBeenCalled();
    stop();
  });

  it('查询定义变化时仅重查变化的数据源，不能套用旧执行行', async (): Promise<void> => {
    const { request, response } = scenario('execute-success');
    const bootstrap = prepareExecution(request, response);
    const changed = structuredClone(bootstrap.document);
    if (changed.dataSources.gmv.source.type !== 'query') {
      throw new Error('expected query');
    }
    requiredFixture(changed.dataSources.gmv.source.query.body, 'query body').dsl_list[0].filter = {
      dims: [{ field: 'region', op: 'in', value: ['EU'] }],
    };
    const parsed = parsePage(changed);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const gateway = { fetchData: vi.fn(async (): Promise<{ rows: Array<{ gmv: number }> }> => ({ rows: [{ gmv: 9 }] })) };
    let result: PageDataSnapshots = new Map();
    const stop = orchestrate(
      parsed.page,
      gateway,
      createFilterState(bootstrap.filters),
      undefined,
      bootstrap,
    ).subscribe((value): void => {
      result = value;
    });
    await flush();
    expect(gateway.fetchData).toHaveBeenCalledTimes(1);
    expect(result.get('gmv')).toMatchObject({ status: 'ready', rows: [{ gmv: 9 }] });
    expect(result.get('orders')).toEqual(bootstrap.snapshots.get('orders'));
    stop();
  });

  it('当前分层参数回执必须匹配明确输入，不能以历史或默认值替代', (): void => {
    const { request, response: archived } = scenario('execute-success');
    const document = structuredClone(inlineParams);
    const response = { ...archived, document };
    request.target = {
      kind: 'draft',
      ref: { pageId: document.id, revisionId: 'r1', resourceId: 'metadata' },
    };
    response.target = structuredClone(request.target);
    request.explicitInputs = { region: ['欧洲区'] };
    response.appliedInputs = {
      region: ['中国区'],
      'report-period': { start: '2026-01', end: '2026-06' },
    };
    expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow('回执未使用本次明确输入');
  });

  it.each(['execution', 'document'])(
    'candidate loading hides a valid %s initial snapshot, then releases it without a redundant query',
    async (kind): Promise<void> => {
      const document = dimensionDocument();
      const request: ExecutionRequest = {
        target: {
          kind: 'draft',
          ref: { pageId: document.id, revisionId: 'r1', resourceId: 'metadata' },
        },
        operationId: 'execute',
        explicitInputs: {},
      };
      const response = {
        status: 'success',
        target: request.target,
        operationId: 'execute',
        executionId: 'execution',
        conditionKey: 'allowed',
        document,
        appliedInputs: { regions: ['NA'], heading: 'Actual' },
        filterValues: {
          'region-filter': { type: 'dimension', dimension: 'region', values: ['NA'] },
        },
        dataSources: Object.fromEntries(
          Object.keys(document.dataSources).map((id): ExecutionEntry => [
            id,
            {
              status: 'success',
              rows: [{ region: 'NA', gmv: 100 }],
              totalCount: 1,
              conditionKey: 'allowed',
            },
          ]),
        ),
      };
      const bootstrap = prepareExecution(request, response);
      const parsed = parsePage(document, { textValues: { values: bootstrap.params } });
      if (!parsed.ok) {
        throw Error('invalid fixture');
      }
      const page = initializePageParams(parsed.page, bootstrap.params);
      if (kind === 'document') {
        for (const source of Object.values(page.dataSources)) {
          if (source.source.type === 'query') {
            source.source.initial = {
              capturedAt: new Date().toISOString(),
              rows: [{ region: 'NA', gmv: 100 }],
              totalCount: 1,
            };
          }
        }
      }
      const state = createFilterState(bootstrap.filters, page.filters, new Map(), {
        candidates: true,
      });
      const gateway = {
        fetchData: vi.fn(
          async (): Promise<FixtureBatch<{ region: string; gmv: number }>> => ({
            rows: [{ region: 'fresh', gmv: 1 }],
            totalCount: 1,
          }),
        ),
      };
      let latest: PageDataSnapshots = new Map();
      const stop = orchestrate(
        page,
        gateway,
        state,
        undefined,
        kind === 'execution' ? bootstrap : undefined,
      ).subscribe((value): PageDataSnapshots => (latest = value));
      await flush();
      expect(latest.get('sales')?.status).toBe('loading');
      expect(gateway.fetchData).not.toHaveBeenCalled();
      state.candidate('region-filter', 'ready', ['NA', 'APAC']);
      await flush();
      expect(latest.get('sales')).toMatchObject({
        status: 'ready',
        rows: [{ region: 'NA', gmv: 100 }],
      });
      expect(gateway.fetchData).not.toHaveBeenCalled();
      state.candidate('region-filter', 'error');
      await flush();
      expect(latest.get('sales')?.status).toBe('loading');
      state.candidate('region-filter', 'ready', ['NA', 'APAC']);
      await flush();
      expect(gateway.fetchData).toHaveBeenCalledTimes(1);
      const sales = latest.get('sales');
      if (sales?.status !== 'ready') {
        throw new Error('Expected the fresh sales snapshot');
      }
      expect(sales.rows[0]?.region).toBe('fresh');
      stop();
    },
  );

  it.each(['condition', 'view'])(
    'changing a gated execution %s discards the pending receipt',
    async (kind): Promise<void> => {
      const document = dimensionDocument();
      const request: ExecutionRequest = {
        target: {
          kind: 'draft',
          ref: { pageId: document.id, revisionId: 'r1', resourceId: 'metadata' },
        },
        operationId: 'execute',
        explicitInputs: {},
      };
      const response = {
        status: 'success',
        target: request.target,
        operationId: 'execute',
        executionId: 'execution',
        conditionKey: 'allowed',
        document,
        appliedInputs: { regions: ['NA'], heading: 'Actual' },
        filterValues: {
          'region-filter': { type: 'dimension', dimension: 'region', values: ['NA'] },
        },
        dataSources: Object.fromEntries(
          Object.keys(document.dataSources).map((id): ExecutionEntry => [
            id,
            {
              status: 'success',
              rows: [{ region: 'stale', gmv: 100 }],
              totalCount: 1,
              conditionKey: 'allowed',
            },
          ]),
        ),
      };
      const bootstrap = prepareExecution(request, response);
      const parsed = parsePage(document, { textValues: { values: bootstrap.params } });
      if (!parsed.ok) {
        throw Error('invalid');
      }
      const page = initializePageParams(parsed.page, bootstrap.params);
      const state = createFilterState(bootstrap.filters, page.filters, new Map(), {
        candidates: true,
      });
      const gateway = {
        fetchData: vi.fn(
          async (): Promise<FixtureBatch<{ region: string; gmv: number }>> => ({
            rows: [{ region: 'fresh', gmv: 1 }],
            totalCount: 1,
          }),
        ),
      };
      const stream = orchestrate(page, gateway, state, undefined, bootstrap);
      let latest: PageDataSnapshots = new Map();
      const stop = stream.subscribe((value): PageDataSnapshots => (latest = value));
      if (kind === 'view') {
        stream.setQuerySort('sales', [{ field: 'gmv', direction: 'desc' }]);
      } else {
        state.write('region-filter', { type: 'dimension', dimension: 'region', values: ['APAC'] });
        state.write('region-filter', { type: 'dimension', dimension: 'region', values: ['NA'] });
      }
      state.candidate('region-filter', 'ready', ['NA', 'APAC']);
      await flush();
      expect(gateway.fetchData).toHaveBeenCalledTimes(1);
      const sales = latest.get('sales');
      if (sales?.status !== 'ready') {
        throw new Error('Expected the fresh sales snapshot');
      }
      expect(sales.rows[0]?.region).toBe('fresh');
      stop();
    },
  );

  it('validates trusted execution values for dimensions with URL synchronization disabled', (): void => {
    const { request, response } = scenario('execute-success');
    response.document.schemaVersion = '6.131';
    response.document.filters = [
      { id: 'service', type: 'dimension', dimension: 'service', urlParams: false },
    ];
    const local = { type: 'dimension', dimension: 'service', values: ['selected-service'] };
    response.filterValues = { service: local };
    expect(prepareExecution(request, response).filters.get('service')).toEqual(local);
    response.filterValues.service = { ...local, dimension: 'other' };
    expect((): ExecutionBootstrap => prepareExecution(request, response)).toThrow(
      expect.objectContaining({ code: 'RESPONSE_MISMATCH' }),
    );
  });
});

describe('dialect-neutrality', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  /**
   * 编排器方言无关性(ADR-0034/issue #79):统一运行时不知道查询定义背后是
   * 哪种协议。language 与查询体按数据源分支原样透传,分页页大小只经查询
   * 定义自述的协议中立能力读取,编排层源码不出现协议方言词汇。
   */
  function pagedQueryPage(order: unknown): Page {
    return {
      schemaVersion: '6.5',
      id: 'dialect-neutrality',
      dataSources: {
        sales: {
          fields: {
            region: {
              queryField: '地区',
              type: 'string',
              role: 'dimension',
              nullable: false,
            },
            revenue: {
              queryField: '收入',
              type: 'number',
              role: 'measure',
              nullable: false,
            },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['地区'],
                    output_metrics: ['收入'],
                    filter: { dims: [], metrics: [] },
                    order: order as never,
                  },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'sales-table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: {
                columns: [
                  { field: 'region', title: '区域' },
                  { field: 'revenue', title: '收入' },
                ],
                pagination: { mode: 'query' },
              },
            },
          ],
        },
      ],
    };
  }

  function recordingGateway(received: EffectiveQuery[]): DataGateway {
    return {
      async fetchData(query): Promise<FixtureBatch<{ region: string; revenue: number }>> {
        received.push(query);
        return { rows: [{ region: '华东', revenue: 42 }], totalCount: 1 };
      },
    };
  }

  describe('编排器方言无关性', (): void => {
    it('生效查询的 language 与查询体从查询定义分支原样透传', async (): Promise<void> => {
      const page = pagedQueryPage({ offset: 0, limit: 10 });
      const source = page.dataSources.sales;
      if (source.source.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      const definition = source.source.query;
      const received: EffectiveQuery[] = [];
      const unsubscribe = orchestrate(page, recordingGateway(received)).subscribe((): void => {});
      await flush();

      expect(received).toHaveLength(1);
      expect(received[0].language).toBe(definition.language);
      expect(received[0].body).toBe(definition.body);
      unsubscribe();
    });

    it('分页页大小与查询定义自述的分页能力一致', async (): Promise<void> => {
      const page = pagedQueryPage({ offset: 0, limit: 10 });
      const source = page.dataSources.sales;
      if (source.source.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      const received: EffectiveQuery[] = [];
      const unsubscribe = orchestrate(page, recordingGateway(received)).subscribe((): void => {});
      await flush();

      expect(received[0].pagination).toEqual({
        offset: 0,
        limit: declaredPaginationLimit(source.source.query),
      });
      unsubscribe();
    });

    it('查询定义未自述合法分页能力时,生效查询不携带分页', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      const unsubscribe = orchestrate(
        pagedQueryPage({ limit: '10' }),
        recordingGateway(received),
      ).subscribe((): void => {});
      await flush();

      expect(received).toHaveLength(1);
      expect(received[0].pagination).toBeUndefined();
      unsubscribe();
    });

    it('编排层源码不出现协议方言词汇(issue #79 验收)', (): void => {
      const sourceDirectory = join(dirname(fileURLToPath(import.meta.url)), '../src');
      // 递归:把实现挪进子目录不该让它逃过这条守护。
      const fileNames = readdirSync(sourceDirectory, { recursive: true })
        .map(String)
        .filter((entry): boolean => entry.endsWith('.ts'));
      expect(fileNames.length).toBeGreaterThan(0);
      for (const fileName of fileNames) {
        const content = readFileSync(join(sourceDirectory, fileName), 'utf8');
        expect(content, `${fileName} 不得直读 DQE 线格式`).not.toContain('dsl_list');
        expect(content, `${fileName} 不得硬编码协议判别值`).not.toContain("language: 'dqe'");
      }
    });
  });
});

describe('page-contract-integration', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  function page(document: unknown): Page {
    expect(validate(document)).toEqual([]);
    return document as Page;
  }

  function gatewayReturning(rows: Row[]): { gateway: DataGateway; received: EffectiveQuery[] } {
    const received: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<FixtureBatch<Row>> {
        received.push(query);
        return { rows, totalCount: rows.length };
      },
    };
    return { gateway, received };
  }

  function subscribe(document: Page, gateway: DataGateway): {
    pushes: PageDataSnapshots[];
    latest: () => PageDataSnapshots;
  } {
    const pushes: PageDataSnapshots[] = [];
    orchestrate(document, gateway).subscribe((snapshots): number => pushes.push(snapshots));
    return {
      pushes,
      latest: (): PageDataSnapshots => requiredFixture(pushes.at(-1), 'latest snapshots'),
    };
  }

  describe('4.0 页面契约与统一运行时集成', (): void => {
    it('inline 契约样例直接生成终态数据快照，不访问数据网关', (): void => {
      const { gateway, received } = gatewayReturning([]);
      const result = subscribe(page(inlineReportDocument), gateway);

      expect(received).toEqual([]);
      expect(result.pushes).toHaveLength(1);
      expect(result.latest().get('report-header')).toBeUndefined();
      expect(result.latest().get('overview')).toEqual({
        status: 'ready',
        rows: [{ gmv: 632300000000 }],
      });
    });

    it('query 契约样例经数据网关产生 loading 到 ready 的数据快照', async (): Promise<void> => {
      const { gateway, received } = gatewayReturning([{ region: '华东', gmv: 42 }]);
      const result = subscribe(page(queryDashboardDocument), gateway);

      expect(result.latest().get('sales')).toEqual({
        status: 'loading',
      });
      await flush();

      expect(received).toEqual([
        {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['region'],
                output_metrics: ['gmv'],
                filter: { dims: [], metrics: [] },
                order: { offset: 0, limit: 20 },
              },
            ],
          },
          fieldMappings: {
            region: {
              queryField: 'region',
              type: 'string',
              role: 'dimension',
              nullable: false,
            },
            gmv: {
              queryField: 'gmv',
              type: 'number',
              role: 'measure',
              nullable: false,
            },
          },
          pagination: { offset: 0, limit: 20 },
          filterValues: [],
        },
      ]);
      expect(result.latest().get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '华东', gmv: 42 }],
        totalCount: 1,
      });
    });

    it('mixed 契约样例保持 inline 终态，并独立推进 query 数据槽', async (): Promise<void> => {
      const { gateway } = gatewayReturning([{ 'stat-date': '2026-07-21', gmv: 12 }]);
      const result = subscribe(page(mixedPageDocument), gateway);

      expect(result.latest().get('fixed-target')).toEqual({
        status: 'ready',
        rows: [{ target: 1000000 }],
      });
      expect(result.latest().get('live-sales')).toEqual({
        status: 'loading',
      });
      await flush();

      expect(result.latest().get('fixed-target')).toEqual({
        status: 'ready',
        rows: [{ target: 1000000 }],
      });
      expect(result.latest().get('live-sales')).toEqual({
        status: 'ready',
        rows: [{ 'stat-date': '2026-07-21', gmv: 12 }],
        totalCount: 1,
      });
    });

    it('Tokens 页面所有组件数据槽都解析为对应 inline 数据行', (): void => {
      const document = page(tokensReportDocument);
      const { gateway, received } = gatewayReturning([]);
      const result = subscribe(document, gateway);
      const snapshots = result.latest();

      expect(received).toEqual([]);
      for (const section of document.sections) {
        for (const component of section.components) {
          if (!component.data) {
            continue;
          }
          for (const sourceId of Object.values(component.data)) {
            const source = document.dataSources[sourceId].source;
            expect(source.type).toBe('inline');
            if (source.type !== 'inline') {
              continue;
            }
            expect(snapshots.get(sourceId)).toEqual(
              source.rows.length === 0
                ? { status: 'empty' }
                : { status: 'ready', rows: source.rows },
            );
          }
        }
      }
    });
  });
});
