import { describe, expect, it, vi } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { EffectiveQuery, Page } from '@metriccanvas/page/internal';
import pagedJoinFixture from '../../page/fixtures/contract-valid/paged-join-page.json';
import pagedUnionFixture from '../../page/fixtures/contract-valid/paged-union-page.json';
import { DqeGatewayError } from '../src/dqe';
import type { DataGateway, DataGatewayResult } from '../src/ports';
import { previewPageDataSource } from '../src/preview';

function parseFixture(raw: unknown): Page {
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}

interface TestResultBinding {
  source: string;
  field: string;
  target: 'dimension';
  queryField: string;
  maxValues: number;
}

function querySource(
  metric: string,
  resultBindings?: TestResultBinding[],
): Record<string, unknown> {
  return {
    fields: {
      region: {
        type: 'string',
        role: 'dimension',
        nullable: false,
        queryField: 'region',
        label: '区域',
      },
      [metric]: {
        type: 'number',
        role: 'measure',
        nullable: false,
        queryField: metric,
        label: metric,
      },
    },
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['region'],
              output_metrics: [metric],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
        ...(resultBindings ? { resultBindings } : {}),
      },
    },
  };
}

function multiRolePage(): Page {
  return parseFixture({
    schemaVersion: '6.152',
    id: 'r02-single-source-preview',
    layout: 'dashboard',
    meta: { title: '显式单源预览测试' },
    dataSources: {
      'active-source': querySource('active_metric'),
      'inactive-tab-source': querySource('inactive_metric'),
      'unbound-draft-source': querySource('draft_metric'),
      'detail-query-source': querySource('detail_metric'),
      'upstream-source': querySource('upstream_metric'),
      'dependent-source': querySource('dependent_metric', [
        {
          source: 'upstream-source',
          field: 'region',
          target: 'dimension',
          queryField: 'region',
          maxValues: 100,
        },
      ]),
    },
    sections: [
      {
        id: 'main-sec',
        components: [
          {
            id: 'tabs',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              defaultTab: 'tab-1',
              tabs: [
                {
                  id: 'tab-1',
                  label: '首页签',
                  components: [
                    {
                      id: 'tbl-active',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'active-source' },
                      props: { columns: [{ field: 'region', title: '区域' }] },
                    },
                  ],
                },
                {
                  id: 'tab-2',
                  label: '隐藏页签',
                  components: [
                    {
                      id: 'tbl-inactive',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'inactive-tab-source' },
                      props: { columns: [{ field: 'region', title: '区域' }] },
                    },
                  ],
                },
              ],
            },
          },
          {
            id: 'tbl-dep',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'dependent-source' },
            props: { columns: [{ field: 'region', title: '区域' }] },
          },
        ],
      },
    ],
    detailViews: [
      {
        id: 'detail-q',
        mode: 'query',
        components: [
          {
            id: 'detail-tbl',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'detail-query-source' },
            props: { columns: [{ field: 'region', title: '区域' }] },
          },
        ],
      },
    ],
  });
}

function metricName(query: EffectiveQuery): string {
  const metrics = query.body.dsl_list[0]?.output_metrics;
  return Array.isArray(metrics) ? String(metrics[0] ?? '') : '';
}

describe('previewPageDataSource (explicit-root single-source execution)', (): void => {
  it.each([
    ['inactive-tab-source', 'inactive_metric'],
    ['unbound-draft-source', 'draft_metric'],
    ['detail-query-source', 'detail_metric'],
  ] as const)(
    'executes %s directly with zero requests for unrelated page data sources',
    async (targetSourceId, expectedMetric): Promise<void> => {
      const page = multiRolePage();
      const requestedMetrics: string[] = [];
      const fetchData = vi.fn(async (query: EffectiveQuery): Promise<DataGatewayResult> => {
        const metric = metricName(query);
        requestedMetrics.push(metric);
        return {
          rows: [
            { region: '华东', [metric]: 10 },
            { region: '华南', [metric]: 20 },
            { region: '华北', [metric]: 30 },
          ],
          totalCount: 3,
        };
      });

      const result = await previewPageDataSource({
        page,
        targetSourceId,
        gateway: { fetchData },
        maxRows: 2,
      });

      expect(result).toEqual({
        status: 'ready',
        rows: [
          { region: '华东', [expectedMetric]: 10 },
          { region: '华南', [expectedMetric]: 20 },
        ],
        totalCount: 3,
      });
      expect(requestedMetrics).toEqual([expectedMetric]);
      expect(fetchData).toHaveBeenCalledTimes(1);
    },
  );

  it('executes required resultSourceIds dependencies without querying unrelated sources', async (): Promise<void> => {
    const page = multiRolePage();
    const requestedMetrics: string[] = [];
    const fetchData = vi.fn(async (query: EffectiveQuery): Promise<DataGatewayResult> => {
      const metric = metricName(query);
      requestedMetrics.push(metric);
      return {
        rows: [{ region: '华东', [metric]: 99 }],
        totalCount: 1,
      };
    });

    const result = await previewPageDataSource({
      page,
      targetSourceId: 'dependent-source',
      gateway: { fetchData },
    });

    expect(result).toEqual({
      status: 'ready',
      rows: [{ region: '华东', dependent_metric: 99 }],
      totalCount: 1,
    });
    expect(requestedMetrics).toEqual(['upstream_metric', 'dependent_metric']);
  });

  it('executes a pagedJoin member sub-source directly without querying sibling members or other sources', async (): Promise<void> => {
    const page = parseFixture(pagedJoinFixture);
    const requestedSources: string[] = [];
    const fetchData = vi.fn(
      async (_query: EffectiveQuery, context?: { dataSourceIds?: readonly string[] }): Promise<DataGatewayResult> => {
        requestedSources.push(...(context?.dataSourceIds ?? []));
        return {
          rows: [{ 'rep-office-code': 'O01', 'bidding-amount': 500 }],
          totalCount: 1,
        };
      },
    );

    const result = await previewPageDataSource({
      page,
      targetSourceId: 'office-bidding',
      gateway: { fetchData },
      maxRows: 5,
    });

    expect(result).toEqual({
      status: 'ready',
      rows: [{ 'rep-office-code': 'O01', 'bidding-amount': 500 }],
      totalCount: 1,
    });
    expect(requestedSources).toEqual(['office-bidding']);
    expect(fetchData).toHaveBeenCalledTimes(1);
  });

  it('executes a pagedUnion member sub-source directly without querying sibling members', async (): Promise<void> => {
    const page = parseFixture(pagedUnionFixture);
    const requestedSources: string[] = [];
    const fetchData = vi.fn(
      async (_query: EffectiveQuery, context?: { dataSourceIds?: readonly string[] }): Promise<DataGatewayResult> => {
        requestedSources.push(...(context?.dataSourceIds ?? []));
        return {
          rows: [
            {
              'contract-localRowId': '1',
              'contract-approverId': 'A1',
              'contract-approver': '审批人甲',
              'contract-regionId': 'R1',
              'contract-region': '华东',
              'contract-officeId': 'O1',
              'contract-office': '上海处',
              'contract-roleId': 'RL1',
              'contract-role': '评审',
              'contract-decisionCount': 12,
              'contract-validOpinionCount': 10,
              'contract-validOpinionRate': 83.3,
            },
          ],
          totalCount: 1,
        };
      },
    );

    const result = await previewPageDataSource({
      page,
      targetSourceId: 'contract',
      gateway: { fetchData },
      maxRows: 5,
    });

    expect(result.status).toBe('ready');
    expect(requestedSources).toEqual(['contract']);
    expect(fetchData).toHaveBeenCalledTimes(1);
  });

  it('returns empty, error, nonexistent target, and abort outcomes cleanly without hanging', async (): Promise<void> => {
    const page = multiRolePage();

    const emptyResult = await previewPageDataSource({
      page,
      targetSourceId: 'active-source',
      gateway: {
        fetchData: vi.fn(async (): Promise<DataGatewayResult> => ({ rows: [], totalCount: 0 })),
      },
    });
    expect(emptyResult).toEqual({ status: 'empty', rows: [], totalCount: 0 });

    const errorResult = await previewPageDataSource({
      page,
      targetSourceId: 'active-source',
      gateway: {
        fetchData: vi.fn(async (): Promise<never> => {
          throw new DqeGatewayError('DQE_FORBIDDEN', '无权限(403)');
        }),
      },
    });
    expect(errorResult).toEqual({
      status: 'error',
      error: { code: 'DQE_FORBIDDEN', message: '无权限(403)' },
    });

    const missingFetch = vi.fn<DataGateway['fetchData']>();
    const missingResult = await previewPageDataSource({
      page,
      targetSourceId: 'nonexistent-source',
      gateway: { fetchData: missingFetch },
    });
    expect(missingResult.status).toBe('error');
    if (missingResult.status === 'error') {
      expect(missingResult.error.code).toBe('DQE_QUERY_REJECTED');
      expect(missingResult.error.message).toContain('nonexistent-source');
    }
    expect(missingFetch).not.toHaveBeenCalled();

    const preAborted = new AbortController();
    preAborted.abort();
    const abortedFetch = vi.fn<DataGateway['fetchData']>();
    const preAbortedResult = await previewPageDataSource({
      page,
      targetSourceId: 'active-source',
      gateway: { fetchData: abortedFetch },
      signal: preAborted.signal,
    });
    expect(preAbortedResult).toEqual({
      status: 'error',
      error: { code: 'DQE_CANCELLED', message: '试跑已取消' },
    });
    expect(abortedFetch).not.toHaveBeenCalled();

    const midController = new AbortController();
    const neverResolvingGateway: DataGateway = {
      fetchData: vi.fn((): Promise<DataGatewayResult> => new Promise((): void => {})),
    };
    const pending = previewPageDataSource({
      page,
      targetSourceId: 'active-source',
      gateway: neverResolvingGateway,
      signal: midController.signal,
    });
    midController.abort();
    expect(await pending).toEqual({
      status: 'error',
      error: { code: 'DQE_CANCELLED', message: '试跑已取消' },
    });
  });
});
