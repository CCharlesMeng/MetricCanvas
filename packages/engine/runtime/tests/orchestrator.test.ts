import { describe, expect, it, vi } from 'vitest';
import { type Page, parsePage } from '@metriccanvas/page';
import { QUERY_ERROR_CODES, type EffectiveQuery } from '@metriccanvas/page/internal';
import { createFilterState, type FilterValues } from '../src/filter-state';
import { createDimensionValuesLoader } from '../src/dimension-values';
import { prepareExportSnapshots } from '../src/export-snapshots';
import { previewPageDataSource, readInspectedColumn } from '../src/inspection/auxiliary';
import { defaultSourceView } from '@metriccanvas/data-execution/runtime';
import { createDataInspector } from '../src/inspection/session';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type DataGateway, type QueryDiagnosticContext } from '../src/ports';
import { sameFilterValues } from '../src/filter-state/normalize';
import { queryCondition } from '../src/orchestrator/helpers';
import { notifySnapshotSubscriber, reusableSnapshot } from '../src/orchestrator/snapshots';
import { canSetQueryPageSize, resolveQuerySortUpdate } from '../src/table/presentation-session';
import { type FixtureBatch, requiredFixture } from './required-fixture';
import { createDqeGateway } from '@metriccanvas/data-execution/dqe';
import example from '../../../../pages/capabilities/query/query-execution-and-objects.json';

describe('orchestrator', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  function page(): Page {
    return {
      schemaVersion: '6.5',
      id: 'mixed-runtime',
      filters: [
        {
          id: 'region-filter',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
        },
      ],
      dataSources: {
        target: {
          fields: {
            target: { type: 'number', role: 'measure', nullable: false },
          },
          source: { type: 'inline', rows: [{ target: 100 }] },
        },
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
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'region-filter': { target: 'dimension', queryField: '地区' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'target-card',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'target' },
              props: { rows: [{ label: '目标', valueField: 'target' }] },
            },
            {
              id: 'sales-table',
              type: 'table',
              layout: { span: 8 },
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
    };
  }

  describe('independent inspection session', (): void => {
    function observedPage(response: unknown) {
      const dataInspector = createDataInspector();
      const fetchImpl = vi.fn(
        async (): Promise<Response> => Response.json({ retCode: 'CBC.0000', results: [response] }),
      );
      const gateway = createDqeGateway({ fetchImpl });
      const stream = orchestrate(page(), gateway, undefined, { pageRevisionId: 'r1' }, undefined, {
        dataInspector,
      });
      const snapshots: PageDataSnapshots[] = [];
      const stop = stream.subscribe((value): void => {
        snapshots.push(value);
      });
      return { dataInspector, fetchImpl, stream, snapshots, stop };
    }

    it('distinguishes upstream empty from initial data without changing reads', async (): Promise<void> => {
      const { dataInspector, fetchImpl, stop } = observedPage({
        code: 'SUCCESS',
        data: [],
        total_count: 0,
      });
      const changed = vi.fn();
      const release = dataInspector.subscribe(changed);
      await flush();
      expect(dataInspector.read()?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'sales', status: 'empty', origin: 'dqe', rows: 0 }),
          expect.objectContaining({ id: 'target', status: 'ready', origin: 'inline', rows: 1 }),
        ]),
      );
      expect(dataInspector.currentIssues()).toEqual([]);
      const sources = dataInspector.read()?.sources;
      expect(sources?.find((source): boolean => source.id === 'sales')?.fact?.shape).toMatchObject({
        resultIndex: 0,
        rows: 0,
        total: 0,
        checked: 0,
        kind: 'array',
      });
      expect(
        sources?.find((source): boolean => source.id === 'target')?.snapshotShape,
      ).toMatchObject({
        rows: 1,
        columns: [{ id: 'target', types: ['number'], nulls: 0, missing: 0 }],
      });
      expect(changed).toHaveBeenCalled();
      release();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      stop();
      expect(dataInspector.read()).toBeUndefined();
      expect(dataInspector.currentIssues()).toBeUndefined();
    });

    it('retains containers and inactive children without inventing bindings', async (): Promise<void> => {
      const current = page();
      const first = current.sections[0].components[0];
      if (first.type !== 'metricCard') {
        throw Error('Expected metric card');
      }
      current.sections[0].components[0] = {
        type: 'tabContainer',
        id: 'tabs',
        layout: first.layout,
        props: {
          defaultTab: 'a',
          tabs: [
            { id: 'a', label: '显示', components: [first] },
            { id: 'b', label: '隐藏', components: [{ ...first, id: 'second' }] },
          ],
        },
      };
      const dataInspector = createDataInspector();
      const gateway = createDqeGateway({
        fetchImpl: async (): Promise<Response> =>
          Response.json({
            retCode: 'CBC.0000',
            results: [{ code: 'SUCCESS', data: [], total_count: 0 }],
          }),
      });
      const stop = orchestrate(current, gateway, undefined, undefined, undefined, {
        dataInspector,
      }).subscribe((): void => {});
      await flush();
      const list = dataInspector.read()?.components;
      expect(list?.map((item): string => item.id)).toEqual([
        'tabs',
        'target-card',
        'second',
        'sales-table',
      ]);
      expect(list?.[0]?.slots).toEqual({});
      stop();
    });

    it('groups shared execution but retains each failed source once across component bindings', async (): Promise<void> => {
      const current = page();
      current.dataSources.alias = structuredClone(current.dataSources.sales);
      const components = current.sections[0].components;
      const table = components[1];
      if (table.type !== 'table') {
        throw new Error('Expected a sales table in the fixture');
      }
      for (const id of ['sales', 'alias']) {
        components.push({ ...structuredClone(table), id: `${id}-copy`, data: { main: id } });
      }
      const dataInspector = createDataInspector();
      const gateway = createDqeGateway({
        fetchImpl: async (): Promise<Response> =>
          Response.json({
            retCode: 'CBC.0000',
            results: [{ code: 'NO_MATCH', data: [] }],
          }),
      });
      const stop = orchestrate(current, gateway, undefined, undefined, undefined, {
        dataInspector,
      }).subscribe((): void => {});
      await flush();
      const history = dataInspector.read()?.history;
      expect(history).toHaveLength(1);
      expect(history?.[0]).toMatchObject({ shared: true, upstreamCode: 'NO_MATCH' });
      expect(history?.[0].sourceIds.slice().sort()).toEqual(['alias', 'sales']);
      expect(
        dataInspector
          .currentIssues()
          ?.map((issue): string => issue.dataSourceId)
          .sort(),
      ).toEqual(['alias', 'sales']);
      stop();
    });

    it('reports rejected time input without sending a query or exposing the value', async (): Promise<void> => {
      const current = page();
      const source = current.dataSources.sales.source;
      if (source.type !== 'query') {
        throw new Error('Expected sales query');
      }
      const body = source.query.body;
      if (!body) {
        throw new Error('Expected the DQE request body');
      }
      body.dsl_list[0].filter = {
        dims: [],
        metrics: [],
        time: { period: 'month', start: 'PRIVATE-TIME', end: '2026-12' },
      };
      const dataInspector = createDataInspector();
      const fetchImpl = vi.fn(async (): Promise<Response> => Response.json({}));
      const gateway = createDqeGateway({ fetchImpl });
      const stop = orchestrate(current, gateway, undefined, undefined, undefined, {
        dataInspector,
      }).subscribe((): void => {});
      await flush();
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(dataInspector.currentIssues()).toEqual([
        {
          dataSourceId: 'sales',
          code: 'DQE_QUERY_REJECTED',
          message: 'Invalid time parameter',
          detail: { path: 'filter.time.start' },
        },
      ]);
      expect(dataInspector.read()?.history[0]).toMatchObject({
        stage: 'encode',
        trigger: 'initialRead',
        origin: 'local',
      });
      expect(JSON.stringify(dataInspector.read())).not.toContain('PRIVATE');
      stop();
    });

    it('isolates filter, column, trial and export reads from the current failure', async (): Promise<void> => {
      const current = page();
      const dataInspector = createDataInspector();
      const fetchData = vi.fn(async () => ({ rows: [], totalCount: 0 }));
      fetchData.mockRejectedValueOnce(
        Object.assign(new Error('PRIVATE-BODY'), { code: 'DQE_TIMEOUT' }),
      );
      const gateway = {
        fetchData,
        fetchDimensionValues: async () => ({
          kind: 'values' as const,
          candidates: [{ value: 'PRIVATE-VALUE', label: 'PRIVATE-LABEL' }],
        }),
      };
      const stream = orchestrate(current, gateway, undefined, undefined, undefined, {
        dataInspector,
      });
      const stop = stream.subscribe((): void => {});
      await flush();
      const program = stream.getSourceProgram();
      if (!program) {
        throw new Error('Missing active source program');
      }
      const issues = dataInspector.currentIssues();
      expect(issues?.[0]?.code).toBe('DQE_TIMEOUT');
      const loader = createDimensionValuesLoader(gateway, undefined, () => dataInspector);
      loader.load('region', undefined, { filterId: 'region-filter', context: 'PRIVATE-SCOPE' });
      await flush();
      await readInspectedColumn(program, {
        sourceId: 'sales',
        field: 'region',
        conditions: new Map(),
        view: defaultSourceView(current, 'sales'),
        candidateSearch: 'PRIVATE-SEARCH',
      });
      await previewPageDataSource({
        page: current,
        targetSourceId: 'sales',
        gateway,
        dataInspector,
      });
      await prepareExportSnapshots(current, gateway, {
        queries: stream.captureQueries(),
        filters: new Map(),
        signal: new AbortController().signal,
        sharedProgram: program,
        completeSources: ['sales'],
      });
      expect(dataInspector.read()?.history.map((record): string => record.purpose)).toEqual([
        'export',
        'preview',
        'candidate',
        'candidate',
        'screen',
      ]);
      expect(dataInspector.currentIssues()).toEqual(issues);
      expect(JSON.stringify(dataInspector.read())).not.toContain('PRIVATE');
      loader.dispose();
      stop();
    });

    it('retains the screen issue beyond the history limit and keeps revocation across resubscribe', async (): Promise<void> => {
      const { dataInspector, stop, stream } = observedPage({ code: 'NO_MATCH', data: [] });
      await flush();
      const issues = dataInspector.currentIssues();
      const gateway = { fetchData: async () => ({ rows: [], totalCount: 0 }) };
      for (let i = 0; i < 102; i += 1) {
        await previewPageDataSource({
          page: page(),
          targetSourceId: 'sales',
          gateway,
          dataInspector,
        });
      }
      expect(dataInspector.read()?.history).toHaveLength(100);
      expect(dataInspector.read()?.dropped).toBe(3);
      expect(dataInspector.currentIssues()).toEqual(issues);
      stream.setDataInspector?.(undefined);
      stop();
      const again = stream.subscribe((): void => {});
      await flush();
      expect(dataInspector.read()).toBeUndefined();
      again();
    });

    it('disconnects the old reader without restarting a query or transferring its history', async (): Promise<void> => {
      const { dataInspector, fetchImpl, stop, stream } = observedPage({
        code: 'SUCCESS',
        data: [],
        total_count: 0,
      });
      await flush();
      const later = createDataInspector();
      stream.setDataInspector?.(later);
      expect(dataInspector.read()).toBeUndefined();
      expect(later.read()?.history).toEqual([]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      stream.refreshQuery('sales');
      await flush();
      expect(later.read()?.history).toHaveLength(1);
      expect(dataInspector.currentIssues()).toBeUndefined();
      stop();
    });

    it('distinguishes nullable and zero values and keeps field counts local', async (): Promise<void> => {
      const dataInspector = createDataInspector();
      const current = page();
      current.dataSources.sales.fields.revenue.nullable = true;
      const gateway = createDqeGateway({
        fetchImpl: async (): Promise<Response> =>
          Response.json({
            retCode: 'CBC.0000',
            results: [
              {
                code: 'SUCCESS',
                data: [
                  { 地区: 'a', 收入: null },
                  { 地区: 'b', 收入: 0 },
                ],
                total_count: 2,
              },
            ],
          }),
      });
      const stop = orchestrate(current, gateway, undefined, undefined, undefined, {
        dataInspector,
      }).subscribe((): void => {});
      await flush();
      expect(dataInspector.read()?.history[0]).toMatchObject({
        request: { metrics: ['revenue'], dimensions: ['region'] },
        firstRowFields: ['region', 'revenue'],
        shape: {
          checked: 2,
          columns: [
            { id: 'region', first: 'string', types: ['string'] },
            { id: 'revenue', first: 'null', types: ['null', 'number'], nulls: 1, missing: 0 },
          ],
        },
      });
      expect(dataInspector.read()?.history[0]?.fields).toEqual([
        { code: 'NULL_VALUE', fieldId: 'revenue', count: 1 },
      ]);
      expect(dataInspector.currentIssues()).toEqual([]);
      stop();
    });

    it('drops unrecognized response text and separates compatible results from rejections', async (): Promise<void> => {
      const rejected = observedPage({
        code: 'PRIVATE-CODE',
        data: [],
        retDesc: 'PRIVATE-DESCRIPTION',
      });
      const compatible = observedPage({
        code: 'ERROR',
        data: [{ 地区: 'a', 收入: 0 }],
        total_count: 1,
      });
      await flush();
      expect(rejected.dataInspector.currentIssues()).toEqual([
        { dataSourceId: 'sales', code: 'DQE_QUERY_REJECTED', message: 'Query rejected' },
      ]);
      expect(JSON.stringify(rejected.dataInspector.read())).not.toContain('PRIVATE');
      expect(compatible.dataInspector.currentIssues()).toEqual([]);
      expect(compatible.dataInspector.read()?.history[0]?.upstreamCode).toBe('ERROR');
      rejected.stop();
      compatible.stop();
    });

    it('reports only current safe evidence, isolates failing observers and clears on retry', async (): Promise<void> => {
      const { dataInspector, fetchImpl, stop, stream } = observedPage({
        code: 'NO_MATCH',
        data: [],
        retDesc: 'PRIVATE-BODY',
      });
      const failed = dataInspector.subscribe((): never => {
        throw new Error('observer');
      });
      const changed = vi.fn();
      const release = dataInspector.subscribe(changed);
      await flush();
      expect(dataInspector.currentIssues()).toEqual([
        {
          dataSourceId: 'sales',
          code: 'DQE_QUERY_REJECTED',
          message: 'Query rejected',
          detail: { upstreamCode: 'NO_MATCH' },
        },
      ]);
      expect(JSON.stringify(dataInspector.read())).not.toContain('PRIVATE');
      expect(changed).toHaveBeenCalled();
      fetchImpl.mockImplementationOnce(
        async (): Promise<Response> =>
          Response.json({
            retCode: 'CBC.0000',
            results: [
              { code: 'SUCCESS', data: [{ 地区: 'PRIVATE-ROW', 收入: 0 }], total_count: 1 },
            ],
          }),
      );
      stream.refreshAllQueries?.();
      expect(dataInspector.currentIssues()).toEqual([]);
      await flush();
      expect(dataInspector.read()?.history).toHaveLength(2);
      expect(dataInspector.currentIssues()).toEqual([]);
      expect(JSON.stringify(dataInspector.read())).not.toContain('PRIVATE');
      failed();
      release();
      stop();
    });

    it('preserves nonblocking missing numeric evidence without exposing business values', async (): Promise<void> => {
      const { dataInspector, stop } = observedPage({
        code: 'SUCCESS',
        data: [{ 地区: 'PRIVATE-ROW', 'PRIVATE-COLUMN': 1 }],
        total_count: 1,
      });
      await flush();
      expect(dataInspector.read()?.history[0]).toMatchObject({
        request: { metrics: ['revenue'], dimensions: ['region'] },
        firstRowFields: ['region'],
        shape: {
          extra: 1,
          columns: [
            { id: 'region', first: 'string', types: ['string'] },
            { id: 'revenue', types: [], missing: 1, nulls: 0 },
          ],
        },
      });
      expect(dataInspector.read()?.history[0]?.fields).toEqual([
        { fieldId: 'revenue', code: 'MISSING_NUMERIC_QUERY_FIELD', count: 1 },
      ]);
      expect(dataInspector.currentIssues()).toEqual([]);
      expect(JSON.stringify(dataInspector.read())).not.toContain('PRIVATE');
      stop();
    });
  });

  describe('页面数据源快照编排', (): void => {
    it('inline 同步就绪，DQE 从 loading 进入 ready', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      const gateway: DataGateway = {
        async fetchData(query): Promise<FixtureBatch<{ region: string; revenue: number }>> {
          received.push(query);
          return { rows: [{ region: '华东', revenue: 42 }], totalCount: 1 };
        },
      };
      const pushes: PageDataSnapshots[] = [];
      const unsubscribe = orchestrate(page(), gateway).subscribe((value): number =>
        pushes.push(value),
      );

      expect(pushes[0]?.get('target')).toEqual({
        status: 'ready',
        rows: [{ target: 100 }],
      });
      expect(pushes[0]?.get('sales')).toEqual({ status: 'loading' });
      await flush();
      expect(received[0]).toMatchObject({
        language: 'dqe',
        fieldMappings: {
          region: { queryField: '地区', role: 'dimension' },
          revenue: { queryField: '收入', role: 'measure' },
        },
        filterValues: [],
      });
      expect(pushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '华东', revenue: 42 }],
        totalCount: 1,
      });
      unsubscribe();
    });

    it('只在显式筛选绑定变化时重新执行，并写入 queryField', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      const filters = createFilterState();
      const gateway: DataGateway = {
        async fetchData(query): Promise<FixtureBatch<never>> {
          received.push(query);
          return { rows: [], totalCount: 0 };
        },
      };
      const unsubscribe = orchestrate(page(), gateway, filters).subscribe((): void => {});
      await flush();
      filters.write('region-filter', {
        type: 'dimension',
        dimension: 'region',
        values: ['华东'],
      });
      await flush();
      expect(received).toHaveLength(2);
      expect(received[1]?.filterValues).toEqual([
        {
          target: 'dimension',
          queryField: '地区',
          values: ['华东'],
        },
      ]);
      unsubscribe();
    });

    it('部分内嵌初始行直接呈现，保留真实总数且默认入口不补查', async (): Promise<void> => {
      const document = page();
      const source = document.dataSources.sales?.source;
      if (source?.type !== 'query') {
        throw new Error('query required');
      }
      source.initial = {
        capturedAt: '2026-09-30T00:00:00Z',
        rows: Array.from({ length: 20 }, (_, i): { region: string; revenue: number } => ({
          region: `区域${i}`,
          revenue: i,
        })),
        totalCount: 714,
      };
      const rows = Array.from({ length: 714 }, (_, i): { region: string; revenue: number } => ({
        region: `区域${i}`,
        revenue: i,
      }));
      let calls = 0;
      const gateway: DataGateway = {
        async fetchData(): Promise<FixtureBatch<{ region: string; revenue: number }>> {
          calls++;
          return { rows, totalCount: 714 };
        },
      };
      const pushes: PageDataSnapshots[] = [];
      const stream = orchestrate(document, gateway);
      const unsubscribe = stream.subscribe((value): number => pushes.push(value));
      await flush();
      expect(calls).toBe(0);
      expect(pushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: source.initial.rows,
        totalCount: 714,
      });
      unsubscribe();
    });

    it.each([0, 714])('空 initial 保持空态且不查询，总数 %s', async (totalCount): Promise<void> => {
      const document = page();
      const source = document.dataSources.sales.source;
      if (source.type !== 'query') {
        throw new Error('query required');
      }
      source.initial = { capturedAt: '2026-10-08T00:00:00Z', rows: [], totalCount };
      let calls = 0;
      const pushes: PageDataSnapshots[] = [];
      const stop = orchestrate(document, {
        async fetchData(): Promise<{ rows: never[] }> {
          calls++;
          return { rows: [] };
        },
      }).subscribe((value): number => pushes.push(value));
      await flush();
      expect(calls).toBe(0);
      expect(pushes.at(-1)?.get('sales')).toEqual({ status: 'empty', totalCount });
      stop();
    });

    it('五个数据源各自复用完整或部分 initial；仅缺失 initial 的源查询', async (): Promise<void> => {
      const document = page();
      const base = document.dataSources.sales;
      const table = document.sections[0].components[1];
      if (table.type !== 'table') {
        throw new Error('table required');
      }
      document.dataSources = {};
      document.sections[0].components = [];
      for (const [index, totalCount] of [6, 6, 30, 41, 714].entries()) {
        const id = `source-${index}`;
        const sourceDefinition = structuredClone(base);
        if (sourceDefinition.source.type !== 'query') {
          throw new Error('query required');
        }
        sourceDefinition.source.initial = {
          capturedAt: '2026-10-08T00:00:00Z',
          totalCount,
          rows: Array.from(
            { length: Math.min(20, totalCount) },
            (_, revenue): { region: string; revenue: number } => ({
              region: '首屏',
              revenue,
            }),
          ),
        };
        document.dataSources[id] = sourceDefinition;
        document.sections[0].components.push({
          ...structuredClone(table),
          id: `table-${index}`,
          data: { main: id },
        });
      }
      const calls: string[] = [];
      const gateway: DataGateway = {
        async fetchData(_query, context): Promise<FixtureBatch<never>> {
          calls.push(...(context?.dataSourceIds ?? []));
          return { rows: [], totalCount: 0 };
        },
      };
      const stop = orchestrate(document, gateway).subscribe((): void => {});
      await flush();
      expect(calls).toEqual([]);
      stop();
      const source = document.dataSources['source-4'].source;
      if (source.type !== 'query') {
        throw new Error('query required');
      }
      delete source.initial;
      const stopMissing = orchestrate(document, gateway).subscribe((): void => {});
      await flush();
      expect(calls).toEqual(['source-4']);
      stopMissing();
    });

    it('默认入口直接使用内嵌初始行，非默认入口立即查询', async (): Promise<void> => {
      const document = page();
      const source = document.dataSources.sales?.source;
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      source.initial = {
        capturedAt: '2026-08-04T00:00:00+08:00',
        rows: [{ region: '首屏', revenue: 10 }],
        totalCount: 1,
      };
      let calls = 0;
      const gateway: DataGateway = {
        async fetchData(): Promise<FixtureBatch<{ region: string; revenue: number }>> {
          calls += 1;
          return { rows: [{ region: '动态', revenue: 20 }], totalCount: 1 };
        },
      };
      const initialPushes: PageDataSnapshots[] = [];
      const initialStream = orchestrate(document, gateway);
      const unsubscribeInitial = initialStream.subscribe((value): number =>
        initialPushes.push(value),
      );

      expect(initialPushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '首屏', revenue: 10 }],
        totalCount: 1,
      });
      await flush();
      expect(calls).toBe(0);
      unsubscribeInitial();

      const filters = createFilterState();
      filters.write('region-filter', {
        type: 'dimension',
        dimension: 'region',
        values: ['华南'],
      });
      const dynamicPushes: PageDataSnapshots[] = [];
      const unsubscribeDynamic = orchestrate(document, gateway, filters).subscribe(
        (value): number => dynamicPushes.push(value),
      );
      expect(dynamicPushes.at(-1)?.get('sales')).toEqual({ status: 'loading' });
      await flush();
      expect(calls).toBe(1);
      expect(dynamicPushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '动态', revenue: 20 }],
        totalCount: 1,
      });
      filters.write('region-filter', null);
      await flush();
      expect(calls).toBe(2);
      expect(dynamicPushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '动态', revenue: 20 }],
        totalCount: 1,
      });
      unsubscribeDynamic();
    });

    it('动态查询失败进入错误态，不回退到内嵌初始行', async (): Promise<void> => {
      const document = page();
      const source = document.dataSources.sales?.source;
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      source.initial = {
        capturedAt: '2026-08-04T00:00:00+08:00',
        rows: [{ region: '首屏', revenue: 10 }],
      };
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const stream = orchestrate(
        document,
        {
          async fetchData(): Promise<never> {
            throw new Error('查询失败');
          },
        },
        filters,
      );
      const unsubscribe = stream.subscribe((value): number => pushes.push(value));

      filters.write('region-filter', {
        type: 'dimension',
        dimension: 'region',
        values: ['华东'],
      });
      await flush();
      // 普通 Error 未携带查询错误分类,兜底为 UNKNOWN(issue #51)。
      expect(pushes.at(-1)?.get('sales')).toEqual({
        status: 'error',
        error: { code: 'UNKNOWN', message: '查询失败' },
      });
      unsubscribe();
    });

    it('数据快照错误态保留数据网关的稳定错误分类与安全上下文(表驱动)', async (): Promise<void> => {
      const filterSentinel = '筛选哨兵值-华东机密';
      for (const code of QUERY_ERROR_CODES) {
        const document = page();
        const filters = createFilterState();
        const gateway: DataGateway = {
          async fetchData(): Promise<never> {
            // 按结构携带分类,不依赖 DqeGatewayError 类(自定义网关同样成立)。
            throw Object.assign(new Error(`分类 ${code} 的脱值消息`), { code });
          },
        };
        const pushes: PageDataSnapshots[] = [];
        const unsubscribe = orchestrate(document, gateway, filters).subscribe((value): number =>
          pushes.push(value),
        );
        filters.write('region-filter', {
          type: 'dimension',
          dimension: 'region',
          values: [filterSentinel],
        });
        await flush();

        const snapshot = pushes.at(-1)?.get('sales');
        expect(snapshot).toEqual({
          status: 'error',
          error: { code, message: `分类 ${code} 的脱值消息` },
        });
        // 安全上下文:快照错误序列化检索不到筛选值。
        expect(JSON.stringify(snapshot)).not.toContain(filterSentinel);
        unsubscribe();
      }
    });

    it('封闭集之外的 code 与非 Error 抛出都兜底为 UNKNOWN', async (): Promise<void> => {
      for (const [thrown, expectedMessage] of [
        [Object.assign(new Error('未知分类'), { code: 'SOMETHING_ELSE' }), '未知分类'],
        ['字符串异常', '字符串异常'],
      ] as const) {
        const gateway: DataGateway = {
          async fetchData(): Promise<never> {
            throw thrown;
          },
        };
        const filters = createFilterState();
        const pushes: PageDataSnapshots[] = [];
        const unsubscribe = orchestrate(page(), gateway, filters).subscribe((value): number =>
          pushes.push(value),
        );
        filters.write('region-filter', {
          type: 'dimension',
          dimension: 'region',
          values: ['华东'],
        });
        await flush();
        expect(pushes.at(-1)?.get('sales')).toEqual({
          status: 'error',
          error: { code: 'UNKNOWN', message: expectedMessage },
        });
        unsubscribe();
      }
    });

    it('查询分页写入 offset，越界时回查最后有效页，筛选变化回到第一页', async (): Promise<void> => {
      const document = page();
      const sales = document.dataSources.sales;
      if (sales.source.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      requiredFixture(sales.source.query.body, 'sales query body').dsl_list[0].order = {
        offset: 0,
        limit: 10,
      };
      sales.source.initial = {
        capturedAt: '2026-08-04T00:00:00+08:00',
        rows: Array.from({ length: 10 }, (_, index): { region: string; revenue: number } => ({
          region: `首屏${index + 1}`,
          revenue: index + 1,
        })),
        totalCount: 25,
      };
      const table = document.sections[0].components[1];
      if (table?.type !== 'table') {
        throw new Error('测试组件必须为 table');
      }
      table.props.pagination = { mode: 'query' };
      const received: EffectiveQuery[] = [];
      const gateway: DataGateway = {
        async fetchData(query): Promise<FixtureBatch<{ region: string; revenue: number }>> {
          received.push(query);
          const offset = query.pagination?.offset ?? 0;
          return offset >= 25
            ? { rows: [], totalCount: 25 }
            : { rows: [{ region: `第${offset / 10 + 1}页`, revenue: offset }], totalCount: 25 };
        },
      };
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const stream = orchestrate(document, gateway, filters);
      const unsubscribe = stream.subscribe((value): number => pushes.push(value));

      expect(received).toHaveLength(0);
      stream.setQueryPage('sales', 5);
      await flush();
      await flush();
      expect(received.map((query): number | undefined => query.pagination?.offset)).toEqual([
        50, 20,
      ]);
      expect(pushes.at(-1)?.get('sales')).toEqual({
        status: 'ready',
        rows: [{ region: '第3页', revenue: 20 }],
        totalCount: 25,
      });

      filters.write('region-filter', {
        type: 'dimension',
        dimension: 'region',
        values: ['华东'],
      });
      await flush();
      expect(received.at(-1)?.pagination).toEqual({ offset: 0, limit: 10 });

      stream.setQueryPageSize('sales', 20);
      await flush();
      expect(received.at(-1)?.pagination).toEqual({ offset: 0, limit: 20 });

      stream.setQueryPage('sales', 1);
      await flush();
      expect(received.at(-1)?.pagination).toEqual({ offset: 20, limit: 20 });
      unsubscribe();
    });

    it('生效查询携带查询诊断上下文:页面、页面修订与去重后的全部数据源 id', async (): Promise<void> => {
      const contexts: Array<QueryDiagnosticContext | undefined> = [];
      const gateway: DataGateway = {
        async fetchData(
          _query,
          diagnosticContext,
        ): Promise<FixtureBatch<{ region: string; revenue: number }>> {
          contexts.push(diagnosticContext);
          return { rows: [{ region: '华东', revenue: 42 }], totalCount: 1 };
        },
      };
      const document = page();
      // 复制一份完全相同的查询数据源:生效查询去重后仍应指认两个数据源。
      document.dataSources['sales-copy'] = JSON.parse(
        JSON.stringify(document.dataSources.sales),
      ) as Page['dataSources'][string];
      document.sections[0].components.push({
        id: 'sales-table-copy',
        type: 'table',
        layout: { span: 8 },
        data: { main: 'sales-copy' },
        props: {
          columns: [
            { field: 'region', title: '区域' },
            { field: 'revenue', title: '收入' },
          ],
        },
      });

      const unsubscribe = orchestrate(document, gateway, undefined, {
        pageRevisionId: 'rev-9',
      }).subscribe((): void => {});
      await flush();

      expect(contexts).toEqual([
        {
          pageId: 'mixed-runtime',
          pageRevisionId: 'rev-9',
          dataSourceIds: ['sales', 'sales-copy'],
        },
      ]);
      unsubscribe();
    });
  });
});

describe('orchestrator-helpers', (): void => {
  function compositePage(): Page {
    return {
      schemaVersion: '6.5',
      id: 'composite-helpers-test',
      filters: [],
      dataSources: {
        joined: {
          fields: {
            code: { type: 'string', role: 'dimension', nullable: false },
            amount: { type: 'number', role: 'measure', nullable: false },
          },
          source: {
            type: 'pagedUnion',
            rowKey: 'code',
            sourceField: 'origin',
            members: {
              left: { rowKey: 'code', source: 'left', projection: {} },
              right: { rowKey: 'code', source: 'right', projection: {} },
            },
            ordering: {
              default: [{ field: 'amount', direction: 'desc' }],
              sortableFields: ['amount'],
              nulls: 'last',
            },
            pagination: { pageSize: 50 },
          },
        },
        left: {
          fields: {
            code: { type: 'string', role: 'dimension', nullable: false },
            amount: { type: 'number', role: 'measure', nullable: false },
          },
          source: { type: 'inline', rows: [] },
        },
        right: {
          fields: {
            code: { type: 'string', role: 'dimension', nullable: false },
            amount: { type: 'number', role: 'measure', nullable: false },
          },
          source: { type: 'inline', rows: [] },
        },
      },
      sections: [],
    };
  }

  describe('orchestrator pure helpers', (): void => {
    it('identifies reusable snapshots and compares filter conditions accurately', (): void => {
      expect(reusableSnapshot({ status: 'ready', rows: [] })).toBe(true);
      expect(reusableSnapshot({ status: 'empty' })).toBe(true);
      expect(reusableSnapshot({ status: 'loading' })).toBe(false);
      expect(reusableSnapshot(undefined)).toBe(false);

      const a: FilterValues = new Map([
        ['region', { type: 'dimension', dimension: 'region', values: ['华东'] }],
      ]);
      const b: FilterValues = new Map([
        ['region', { type: 'dimension', dimension: 'region', values: ['华东'] }],
      ]);
      const c: FilterValues = new Map([
        ['region', { type: 'dimension', dimension: 'region', values: ['华北'] }],
      ]);
      expect(sameFilterValues(a, b)).toBe(true);
      expect(sameFilterValues(a, c)).toBe(false);

      expect(
        queryCondition({
          type: 'timeRange',
          mode: 'month',
          from: '2026-01-01',
          to: '2026-01-31',
        }),
      ).toBe(
        JSON.stringify({
          type: 'timeRange',
          mode: 'month',
          from: '2026-01-01',
          to: '2026-01-31',
        }),
      );
    });

    it('enforces composite pageSize cap and sortableFields fallback rules', (): void => {
      const page = compositePage();
      expect(canSetQueryPageSize(page, 'joined', 1000)).toBe(true);
      expect(canSetQueryPageSize(page, 'joined', 1001)).toBe(false);
      expect(canSetQueryPageSize(page, 'left', 5000)).toBe(true);

      expect(
        resolveQuerySortUpdate(page, 'joined', [{ field: 'code', direction: 'asc' }]),
      ).toBeUndefined();
      expect(
        resolveQuerySortUpdate(page, 'joined', [{ field: 'amount', direction: 'asc' }]),
      ).toEqual([{ field: 'amount', direction: 'asc' }]);
      expect(resolveQuerySortUpdate(page, 'joined', [])).toEqual([
        { field: 'amount', direction: 'desc' },
      ]);
    });

    it('isolates exceptions thrown by snapshot subscribers', (): void => {
      const spy = vi.spyOn(console, 'error').mockImplementation((): void => {});
      const subscriber = (): never => {
        throw new Error('subscriber boom');
      };
      expect((): void => notifySnapshotSubscriber(subscriber, new Map())).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });
  });
});

describe('section-request-order', (): void => {
  const turn = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  function fixture(): Page {
    const document = structuredClone(example);
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const cards = requiredFixture(
      page.sections.find((section): boolean => section.id === 'requests'),
      'requests section',
    ).components;
    page.sections = [0, 5, 10].map((start): { id: string; components: typeof cards } => ({
      id: `section-${start}`,
      components: cards.slice(start, start + 5),
    }));
    page.dataSources = Object.fromEntries(
      Object.entries(page.dataSources)
        .filter(([key]): boolean => key.startsWith('query-'))
        .reverse(),
    );
    page.filters = [{ id: 'scope', type: 'dimension', dimension: 'scope', default: ['A'] }];
    for (const source of Object.values(page.dataSources)) {
      if (source.source.type !== 'query') {
        throw Error('Expected ordinary query');
      }
      source.source.query.filterBindings = { scope: { target: 'dimension', queryField: 'scope' } };
    }
    const first = page.sections[0].components[0];
    if (first.type !== 'metricCard') {
      throw Error('Expected first metric card');
    }
    page.sections[0].components[0] = {
      id: 'first-tabs',
      type: 'tabContainer',
      layout: first.layout,
      props: {
        defaultTab: 'shown',
        tabs: [
          {
            id: 'hidden',
            label: '未激活',
            components: [{ ...first, id: 'hidden-card', data: { main: 'query-15' } }],
          },
          { id: 'shown', label: '当前', components: [first] },
        ],
      },
    };
    return page;
  }

  it('submits ready queries in section/component order on mount and filter refresh without waiting for responses', async (): Promise<void> => {
    const pending: Array<{ field: string; resolve: (response: Response) => void }> = [];
    const gateway = createDqeGateway({
      fetchImpl: async (_url, init): Promise<Response> => {
        const {
          dsl_list: [item],
        } = JSON.parse(String(init?.body));
        return new Promise<Response>((resolve): number =>
          pending.push({ field: item.output_metrics[0], resolve }),
        );
      },
    });
    const filters = createFilterState();
    filters.write('scope', { type: 'dimension', dimension: 'scope', values: ['A'] });
    const dispose = orchestrate(fixture(), gateway, filters).subscribe((): void => {});
    const expected = Array.from(
      { length: 15 },
      (_, index): string => `合成数值${String(index + 1).padStart(2, '0')}`,
    );
    function settle(): void {
      pending.splice(0).forEach((call): void =>
        call.resolve(
          Response.json({
            retCode: 'CBC.0000',
            results: [{ code: 'SUCCESS', data: [{ [call.field]: 1 }], total_count: 1 }],
          }),
        ),
      );
    }
    try {
      await turn();
      expect(pending.map((call): string => call.field)).toEqual(expected);
      settle();
      await turn();
      filters.write('scope', { type: 'dimension', dimension: 'scope', values: ['B'] });
      await turn();
      expect(pending.map((call): string => call.field)).toEqual(expected);
    } finally {
      dispose();
      settle();
    }
  });
});
