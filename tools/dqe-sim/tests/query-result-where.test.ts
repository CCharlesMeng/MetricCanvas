import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDqeGateway } from '../../../packages/engine/data-gateway/src/index';
import { prepareExportSnapshots } from '../../../packages/engine/runtime/src/export-snapshots';
import {
  orchestrate,
  type PageDataSnapshots,
} from '../../../packages/engine/runtime/src/orchestrator';
import { type PageDocument, parsePage } from '../../../packages/page/src';
import fixture from '../fixtures/query-result-where-paged.json';
import { executeQueryResultWhere } from '../src/query-result-where';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../src/server';
import { requiredFixture } from './required-fixture';

const document = (): PageDocument =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../pages/capabilities/report/report-filters-and-queries.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
const ids = (rows: Array<Record<string, unknown>>, field = '项目编号'): unknown[] =>
  rows.map((row): unknown => row[field]);
const sorted = (field: string, direction: 'asc' | 'desc'): typeof fixture.projects =>
  [...fixture.projects].sort((a, b): number => {
    const x: unknown = Reflect.get(a, field);
    const y: unknown = Reflect.get(b, field);
    return (
      (direction === 'asc' ? 1 : -1) *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), 'zh-CN')) ||
      a.项目编号.localeCompare(b.项目编号)
    );
  });

interface WindowExchange {
  request: {
    dsl_list: Array<{
      output_metrics: string[];
      order: Record<string, unknown>;
      filter: { dims: Array<{ dim_name: string; dim_value_list: string[] }> };
    }>;
  };
}

function assertWindowRequests(exchanges: WindowExchange[]): void {
  const items = exchanges.flatMap((e): typeof e.request.dsl_list => e.request.dsl_list);
  expect(
    items
      .filter((q): boolean => q.output_metrics.includes('时长'))
      .every((q): boolean => q.order.limit === 10 || q.order.limit === 20),
  ).toBe(true);
  expect(
    items
      .filter((q): boolean => q.output_metrics.includes('得分'))
      .every(
        (q): boolean =>
          !('offset' in q.order) && !('limit' in q.order) && q.filter.dims.length === 1,
      ),
  ).toBe(true);
  expect(items.some((q): boolean => q.order.offset === 20 && q.order.limit === 10)).toBe(true);
  expect(items.every((q): boolean => !('by' in q.order))).toBe(true);
}

describe('query-result-where paged development page', (): void => {
  it('queries only the window, accepts every sortable column, resets pagination and exports the captured window', async (): Promise<void> => {
    const parsed = parsePage(document());
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const whereSections = new Set(['scenario-intro', 'primary-query', 'follow-up-queries']);
    const scenarioPage = {
      ...parsed.page,
      sections: parsed.page.sections.filter((section): boolean => whereSections.has(section.id)),
    };
    const exchanges: WindowExchange[] = [];
    const server = createDqeSimServer({
      logger: (line): number => exchanges.push(JSON.parse(line.slice(line.indexOf('\n') + 1))),
    });
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw Error('server');
    }
    const gateway = createDqeGateway({
      endpoint: `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`,
    });
    const stream = orchestrate(scenarioPage, gateway);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    async function assertWindow(expected: typeof fixture.projects): Promise<void> {
      await expect
        .poll((): unknown[] => {
          const s = snapshots.get('projects');
          return s?.status === 'ready' ? ids(s.rows, 'project-id') : [];
        })
        .toEqual(ids(expected));
      expect(snapshots.get('projects')).toMatchObject({ status: 'ready', totalCount: 80 });
      for (const [id, high] of [
        ['details-high', true],
        ['details-low', false],
      ] as const) {
        const selected = expected.filter(
          (row): boolean =>
            row.状态 === '进行中' && (high ? row.金额 > 3e6 : row.金额 <= 3e6),
        );
        const expectedIds = selected.map((row): string => row.项目编号).sort();
        await expect
          .poll((): unknown[] | null => {
            const s = snapshots.get(id);
            if (s?.status === 'ready') {
              return ids(s.rows, 'project-id').sort();
            }
            if (s?.status === 'empty') {
              return [];
            }
            return null;
          })
          .toEqual(expectedIds);
      }
    }
    try {
      await assertWindow(sorted('金额', 'desc').slice(0, 10));
      expect(
        exchanges
          .flatMap((e): typeof e.request.dsl_list => e.request.dsl_list)
          .filter((q): boolean => q.output_metrics.includes('时长')),
      ).toHaveLength(1);
      stream.setQueryPage('projects', 2);
      await assertWindow(sorted('金额', 'desc').slice(20, 30));
      expect(stream.captureQueries().get('projects')?.pagination).toEqual({
        offset: 20,
        limit: 10,
      });
      for (const [field, external] of [
        ['project-id', '项目编号'],
        ['project-name', '项目名称'],
        ['status', '状态'],
        ['amount', '金额'],
        ['duration', '时长'],
      ]) {
        for (const direction of ['asc', 'desc'] as const) {
          stream.setQuerySort('projects', [{ field, direction }]);
          await assertWindow(sorted(external, direction).slice(0, 10));
          expect(stream.captureQueries().get('projects')).toMatchObject({
            pagination: { offset: 0, limit: 10 },
            sort: [{ queryField: external, direction }],
          });
        }
      }
      stream.setQuerySort('projects', [
        { field: 'status', direction: 'asc' },
        { field: 'amount', direction: 'desc' },
      ]);
      await expect
        .poll(
          (): 'error' | 'ready' | 'loading' | 'empty' | undefined =>
            snapshots.get('projects')?.status,
        )
        .toBe('error');
      expect(snapshots.get('projects')).toMatchObject({ error: { code: 'DQE_CONFIG_ERROR' } });
      stream.setQuerySort('projects', [{ field: 'amount', direction: 'desc' }]);
      const multiple = sorted('金额', 'desc');
      await assertWindow(multiple.slice(0, 10));
      stream.setQueryPage('projects', 1);
      await assertWindow(multiple.slice(10, 20));
      stream.setQueryPageSize('projects', 20);
      await assertWindow(multiple.slice(0, 20));
      stream.setQueryPage('projects', 1);
      await assertWindow(multiple.slice(20, 40));
      const captured = stream.captureQueries();
      expect(captured.get('projects')?.pagination).toEqual({ offset: 20, limit: 20 });
      const exported = await prepareExportSnapshots(
        scenarioPage,
        gateway,
        {
          queries: captured,
          filters: new Map(),
          signal: new AbortController().signal,
        },
      );
      expect(exported.get('projects')).toMatchObject({
        status: 'ready',
        totalCount: 80,
        rows: multiple
          .slice(20, 40)
          .map((row): { 'project-id': string } => ({ 'project-id': row.项目编号 })),
      });
      assertWindowRequests(exchanges);
    } finally {
      stop();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject): typeof server =>
        server.close((error): void => (error ? reject(error) : resolve())),
      );
    }
  });
  it('sorts before pagination and reports the population count', (): void => {
    const item = document().dataSources.projects.source;
    if (item.type !== 'query') {
      throw Error('query');
    }
    const query = requiredFixture(item.query.body, 'query.body').dsl_list[0];
    query.order = { order_by_field: '时长', type: 'asc', limit: 10, offset: 10 };
    const result = executeQueryResultWhere(query);
    expect(result?.code).toBe('SUCCESS');
    expect(result?.data).toEqual(sorted('时长', 'asc').slice(10, 20));
    expect(result?.total_count).toBe(80);
    query.order = { order_by_field: '不存在', type: 'asc', limit: 10 };
    expect(executeQueryResultWhere(query)?.code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  });
  it.each([{ ids: [] }, { ids: ['UNKNOWN'] }])(
    'rejects empty and unknown detail identifiers: $ids',
    ({ ids: projectIds }): void => {
      expect(
        executeQueryResultWhere({
          output_dims: ['项目编号', '项目名称'],
          output_metrics: ['得分', '金额'],
          filter: {
            time: { period: 'month', start: '202610', end: '202610' },
            dims: [{ dim_name: '项目编号', dim_value_list: projectIds }],
            metrics: [],
          },
          order: {},
        })?.code,
      ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
    },
  );
});

it.each(['202610', '2026-10'])(
  'accepts the fixture month in compact or canonical form: %s',
  (month): void => {
    const source = document().dataSources.projects.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    const item = structuredClone(requiredFixture(source.query.body, 'query.body').dsl_list[0]);
    item.filter = { time: { period: 'month', start: month, end: month }, dims: [], metrics: [] };
    expect(executeQueryResultWhere(item)).toMatchObject({ code: 'SUCCESS', total_count: 80 });
  },
);
it.each(['202609', '2026-09', '2026-10-01'])(
  'continues rejecting unsupported fixture periods: %s',
  (month): void => {
    const source = document().dataSources.projects.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    const item = structuredClone(requiredFixture(source.query.body, 'query.body').dsl_list[0]);
    item.filter = { time: { period: 'month', start: month, end: month }, dims: [], metrics: [] };
    expect(executeQueryResultWhere(item)?.code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  },
);
