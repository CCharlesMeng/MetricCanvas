import { describe, expect, it, vi } from 'vitest';
import type { DataGateway, DataGatewayResult } from '@metriccanvas/engine';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { supportedVersions, type PageDocument } from '@metriccanvas/page';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import pagedJoinFixture from '../../../../packages/page/fixtures/contract-valid/paged-join-page.json';
import { executeDataSourcePreview } from '../../src/lib/workbench/data-studio/data-source-verify';
import { requireFixtureValue } from '../support/require-fixture-value';

function metricOf(query: EffectiveQuery): string {
  const metrics = query.body.dsl_list[0]?.output_metrics;
  return Array.isArray(metrics) ? String(metrics[0] ?? '') : '';
}

function makeQuerySource(metric: string): Record<string, unknown> {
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
      },
    },
  };
}

function makeTabbedAndDraftDocument(): PageDocument {
  return {
    schemaVersion: requireFixtureValue(supportedVersions().at(-1), '最新支持版本'),
    id: 'verify-isolation-page',
    layout: 'dashboard',
    meta: { title: '单源试跑隔离验证' },
    dataSources: {
      'first-tab-source': makeQuerySource('first_metric'),
      'second-tab-source': makeQuerySource('second_metric'),
      'draft-source': makeQuerySource('draft_metric'),
      'detail-source': makeQuerySource('detail_metric'),
    },
    sections: [
      {
        id: 'sec-tabs',
        components: [
          {
            id: 'tab-box',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              defaultTab: 't1',
              tabs: [
                {
                  id: 't1',
                  label: '第一页签',
                  components: [
                    {
                      id: 'tbl-1',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'first-tab-source' },
                      props: { columns: [{ field: 'region', title: '区域' }] },
                    },
                  ],
                },
                {
                  id: 't2',
                  label: '第二页签',
                  components: [
                    {
                      id: 'tbl-2',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'second-tab-source' },
                      props: { columns: [{ field: 'region', title: '区域' }] },
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
    detailViews: [
      {
        id: 'dv-query',
        mode: 'query',
        components: [
          {
            id: 'dv-tbl',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'detail-source' },
            props: { columns: [{ field: 'region', title: '区域' }] },
          },
        ],
      },
    ],
  } as unknown as PageDocument;
}

describe('workbench/data-source-verify (explicit-root single-source preview)', (): void => {
  it('previews a pagedJoin member sub-source with zero requests for unrelated sources', async (): Promise<void> => {
    const requestedSources: string[] = [];
    const fetchData = vi.fn(
      async (_query: EffectiveQuery, context?: { dataSourceIds?: string[] }): Promise<DataGatewayResult> => {
        requestedSources.push(...(context?.dataSourceIds ?? []));
        return {
          rows: [
            { 'rep-office-code': 'O01', 'bidding-amount': 1200 },
            { 'rep-office-code': 'O02', 'bidding-amount': 2400 },
          ],
          totalCount: 2,
        };
      },
    );

    const preview = await executeDataSourcePreview(
      pagedJoinFixture as unknown as PageDocument,
      'office-bidding',
      { fetchData },
      new AbortController().signal,
      1,
    );

    expect(preview.rows).toEqual([{ 'rep-office-code': 'O01', 'bidding-amount': 1200 }]);
    expect(requestedSources).toEqual(['office-bidding']);
    expect(fetchData).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['second-tab-source', 'second_metric'],
    ['draft-source', 'draft_metric'],
    ['detail-source', 'detail_metric'],
  ] as const)(
    'previews non-first-tab, draft, and query-detail source (%s) without querying unrelated sources',
    async (targetId, expectedMetric): Promise<void> => {
      const doc = makeTabbedAndDraftDocument();
      const requestedMetrics: string[] = [];
      const fetchData = vi.fn(async (query: EffectiveQuery): Promise<DataGatewayResult> => {
        const metric = metricOf(query);
        requestedMetrics.push(metric);
        return { rows: [{ region: '华东', [metric]: 88 }], totalCount: 1 };
      });

      const preview = await executeDataSourcePreview(
        doc,
        targetId,
        { fetchData },
        new AbortController().signal,
      );

      expect(preview.rows).toEqual([{ region: '华东', [expectedMetric]: 88 }]);
      expect(requestedMetrics).toEqual([expectedMetric]);
      expect(fetchData).toHaveBeenCalledTimes(1);
    },
  );

  it('returns empty rows for empty responses and preserves DqeGatewayError on failures', async (): Promise<void> => {
    const doc = makeTabbedAndDraftDocument();
    const emptyGateway: DataGateway = {
      fetchData: vi.fn(async (): Promise<DataGatewayResult> => ({ rows: [], totalCount: 0 })),
    };
    const empty = await executeDataSourcePreview(
      doc,
      'first-tab-source',
      emptyGateway,
      new AbortController().signal,
    );
    expect(empty).toEqual({ rows: [] });

    const errorGateway: DataGateway = {
      fetchData: vi.fn(async (): Promise<never> => {
        throw new DqeGatewayError('DQE_AUTH_REQUIRED', '需要登录(401)');
      }),
    };
    await expect(
      executeDataSourcePreview(doc, 'first-tab-source', errorGateway, new AbortController().signal),
    ).rejects.toMatchObject({
      name: 'DqeGatewayError',
      code: 'DQE_AUTH_REQUIRED',
    });
  });

  it('fails immediately for nonexistent target sources and aborted AbortSignals with zero gateway calls', async (): Promise<void> => {
    const doc = makeTabbedAndDraftDocument();
    const fetchData = vi.fn<DataGateway['fetchData']>();

    await expect(
      executeDataSourcePreview(doc, 'missing-source', { fetchData }, new AbortController().signal),
    ).rejects.toThrow('missing-source');
    expect(fetchData).not.toHaveBeenCalled();

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      executeDataSourcePreview(doc, 'first-tab-source', { fetchData }, aborted.signal),
    ).rejects.toThrow('试跑已取消');
    expect(fetchData).not.toHaveBeenCalled();

    const liveController = new AbortController();
    const stalledGateway: DataGateway = {
      fetchData: vi.fn((): Promise<DataGatewayResult> => new Promise((): void => {})),
    };
    const running = executeDataSourcePreview(
      doc,
      'first-tab-source',
      stalledGateway,
      liveController.signal,
    );
    liveController.abort();
    await expect(running).rejects.toThrow('试跑已取消');
  });
});
