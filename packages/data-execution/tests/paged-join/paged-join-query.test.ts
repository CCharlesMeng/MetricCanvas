import { afterEach, describe, it, expect, vi } from 'vitest';
import { useDqeTimeoutClock } from '../../../../tests/helpers/dqe-timeout-clock';
import pageDocument from '../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { parsePage } from '@metriccanvas/page';
import {
  type Row,
  type FieldValue,
  dqeRecord,
  type JsonObject,
  type DataSnapshot,
  type Page,
  type TableQueryView,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import { createDqeGateway } from '../../src/dqe/dqe';
import {
  createSourceProgram,
  defaultSourceView,
  initialFilterValues,
  filterTableRows,
} from '../../src/runtime';
import { createPagedJoinPreview } from '../../../../apps/playground/fixtures/query-join-gateway';
import { createRejectionPreview } from '../../../../apps/playground/fixtures/rejection-details/gateway';
import type { DataGateway } from '../../src';
import { fixtureValue } from '../fixtures/required';
import type { DataGatewayResult } from '../../src/ports';

afterEach((): void => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function parsed(document: unknown = pageDocument): Page {
  const result = parsePage(document);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
async function read(
  page: Page,
  gateway: DataGateway,
  patch: Partial<TableQueryView> = {},
  root = 'pjod-projects',
  complete = false,
): Promise<DataSnapshot> {
  const program = createSourceProgram(page, { gateway });
  let snapshot: DataSnapshot | undefined;
  try {
    for await (const update of program.read({
      roots: [root],
      conditions: initialFilterValues(page.filters ?? []),
      views: new Map([[root, { ...defaultSourceView(page, root), ...patch }]]),
      purpose: complete ? 'complete' : 'screen',
    })) {
      if (update.sourceId === root) {
        snapshot = update.snapshot;
      }
    }
    return fixtureValue(snapshot);
  } finally {
    program.dispose();
  }
}
function rows(snapshot: DataSnapshot): Row[] {
  if (snapshot.status !== 'ready') {
    throw Error(JSON.stringify(snapshot));
  }
  return snapshot.rows;
}
describe('query-paged join', (): void => {
  it('rejects an unmapped source default sort when a filter has no explicit table sort', async (): Promise<void> => {
    const page = parsed();
    const member = page.dataSources['pjod-project-information'];
    if (member.source.type !== 'query') {
      throw Error('query');
    }
    fixtureValue(member.source.query.body).dsl_list[0].order = {
      order_by_field: '未声明字段',
      type: 'asc',
    };
    const preview = createPagedJoinPreview();
    expect(
      await read(page, preview.dataGateway, {
        sort: [],
        predicates: [{ field: 'project-status', op: 'in', values: ['已关闭'] }],
      }),
    ).toMatchObject({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED', message: '排序字段缺少结果字段映射，暂不支持查询分页' },
    });
    expect(preview.calls).toHaveLength(0);
  });
  it('encodes limit, offset, sort and page keys at the native DQE request boundary', async (): Promise<void> => {
    const requests: JsonObject[] = [];
    const gateway = createDqeGateway({
      fetchImpl: async (_url, init): Promise<Response> => {
        const items: JsonObject[] = JSON.parse(String(init?.body)).dsl_list;
        requests.push(...items);
        return Response.json({ retCode: 'CBC.0000', results: items.map(nativeReceipt) });
      },
    });
    const snapshot = await read(parsed(), gateway, { pageIndex: 1 });
    expect(rows(snapshot)).toHaveLength(10);
    expect(requests).toHaveLength(2);
    expect(requests[0].order).toMatchObject({
      limit: 10,
      offset: 10,
      order_by_field: '审批次数',
      type: 'desc',
    });
    expect(requests[1].order).toMatchObject({ limit: 10, offset: 0 });
    expect(dqeRecord(requests[1].filter).dims).toContainEqual({
      dim_name: '项目编号',
      dim_value_list: rows(snapshot).map((row): FieldValue => row['project-id']),
    });
  });
  it('applies the record byte budget to a page without retrying a complete read', async (): Promise<void> => {
    const page = parsed();
    const source = page.dataSources['rjod-rejection-overview'].source;
    if (source.type !== 'pagedJoin' || !source.records) {
      throw Error('records');
    }
    source.records.maxBytes = 1024;
    const preview = createRejectionPreview({ rows: 30 });
    expect(await read(page, preview.dataGateway, {}, 'rjod-rejection-overview')).toMatchObject({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED' },
    });
    expect(preview.calls).toHaveLength(2);
  });
  it('floors per-request timeout at 180s and never starts supplements after it', async (): Promise<void> => {
    useDqeTimeoutClock();
    const page = parsed();
    const source = page.dataSources['rjod-rejection-overview'].source;
    if (source.type !== 'pagedJoin' || !source.records) {
      throw Error('records');
    }
    source.records.timeoutMs = 5;
    const calls: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query, _context, signal): Promise<never> {
        calls.push(query);
        return new Promise<never>((_resolve, reject): void =>
          signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true }),
        );
      },
    };
    const pending = read(page, gateway, {}, 'rjod-rejection-overview');
    await vi.advanceTimersByTimeAsync(180_000);
    expect(await pending).toMatchObject({ status: 'error', error: { code: 'DQE_TIMEOUT' } });
    expect(calls).toHaveLength(1);
  });
  it.each([80, 100001])(
    'only selects one page and its keys with %i source rows',
    async (count): Promise<void> => {
      const preview = createPagedJoinPreview(count);
      const snapshot = await read(parsed(), preview.dataGateway);
      expect(snapshot).toMatchObject({ status: 'ready', totalCount: count });
      expect(rows(snapshot)).toHaveLength(10);
      expect(preview.calls).toHaveLength(2);
      expect(preview.calls.every((query): boolean => query.pagination?.limit === 10)).toBe(true);
      expect(preview.calls[0].pagination).toEqual({ offset: 0, limit: 10 });
      expect(
        preview.calls[1].filterValues.find((value): boolean => value.target === 'dimension'),
      ).toMatchObject({ values: rows(snapshot).map((row): FieldValue => row['project-id']) });
    },
  );
  it('keeps display page size separate from bounded supplement batches', async (): Promise<void> => {
    const page = parsed();
    const source = page.dataSources['pjod-projects'].source;
    if (source.type !== 'pagedJoin' || !('batchSize' in source.pagination)) {
      throw Error('query join');
    }
    source.pagination.batchSize = 3;
    const preview = createPagedJoinPreview();
    const snapshot = await read(page, preview.dataGateway, { pageIndex: 2 });
    expect(rows(snapshot)).toHaveLength(10);
    expect(preview.calls[0].pagination).toEqual({ offset: 20, limit: 10 });
    expect(preview.calls.slice(1)).toHaveLength(4);
    expect(preview.calls.slice(1).every((query): boolean => query.pagination?.limit === 3)).toBe(
      true,
    );
  });
  it('selects a filtered B page then looks A up without using the old A sort', async (): Promise<void> => {
    const preview = createPagedJoinPreview();
    const snapshot = await read(parsed(), preview.dataGateway, {
      sort: [],
      predicates: [{ field: 'project-status', op: 'in', values: ['已关闭'] }],
    });
    expect(snapshot).toMatchObject({ totalCount: 40 });
    expect(rows(snapshot).every((row): boolean => row['project-status'] === '已关闭')).toBe(true);
    expect(preview.calls[0].fieldMappings).toHaveProperty('project-status');
    expect(preview.calls[0].sort).toEqual([{ queryField: '项目编号', direction: 'asc' }]);
  });
  it('exports the captured view through pages rather than returning only the screen window', async (): Promise<void> => {
    const preview = createPagedJoinPreview(25);
    const snapshot = await read(parsed(), preview.dataGateway, {}, 'pjod-projects', true);
    expect(rows(snapshot)).toHaveLength(25);
    expect(
      preview.calls
        .filter((query): boolean => 'approval-count' in query.fieldMappings)
        .map((query): number | undefined => query.pagination?.offset),
    ).toEqual([0, 10, 20]);
  });
  it('preserves record identities and repeated association keys without collecting all records', async (): Promise<void> => {
    const preview = createRejectionPreview({ rows: 1205 });
    const snapshot = await read(parsed(), preview.dataGateway, {}, 'rjod-rejection-overview');
    expect(snapshot).toMatchObject({ status: 'ready', totalCount: 1205 });
    expect(rows(snapshot)).toHaveLength(10);
    expect(new Set(rows(snapshot).map((row): FieldValue => row['record-id'])).size).toBe(10);
    const main = preview.calls.filter((query): boolean => 'approval-stage' in query.fieldMappings);
    expect(main).toHaveLength(1);
    expect(main[0].pagination).toEqual({ offset: 0, limit: 10 });
    expect(preview.calls.every((query): boolean => query.pagination?.limit === 10)).toBe(true);
  });
  it('rejects record-mode B operations before making requests', async (): Promise<void> => {
    const preview = createRejectionPreview({ rows: 12 });
    const snapshot = await read(
      parsed(),
      preview.dataGateway,
      { sort: [], predicates: [{ field: 'life-status', op: 'in', values: ['已关闭'] }] },
      'rjod-rejection-overview',
    );
    expect(snapshot).toMatchObject({ status: 'error', error: { code: 'DQE_QUERY_REJECTED' } });
    expect(preview.calls).toHaveLength(0);
  });
  it.each(['duplicate', 'truncated', 'extra'] as const)(
    'fails %s supplement responses without complete recovery',
    async (fault): Promise<void> => {
      const preview = createPagedJoinPreview();
      const gateway: DataGateway = {
        async fetchData(query): Promise<DataGatewayResult> {
          const result = await preview.dataGateway.fetchData(query);
          if ('project-status' in query.fieldMappings) {
            if (fault === 'duplicate') {
              result.rows[1] = { ...result.rows[0] };
            }
            if (fault === 'truncated') {
              result.rows.pop();
            }
            if (fault === 'extra') {
              result.rows[0] = { ...result.rows[0], 'project-id': 'outside' };
            }
          }
          return result;
        },
      };
      expect(await read(parsed(), gateway)).toMatchObject({
        status: 'error',
        error: { code: 'DQE_ROW_CONTRACT_ERROR' },
      });
      expect(preview.calls).toHaveLength(2);
    },
  );
  it('preloads B candidates with no A condition without reading the full join', async (): Promise<void> => {
    const page = parsed();
    const preview = createPagedJoinPreview();
    const program = createSourceProgram(page, { gateway: preview.dataGateway });
    try {
      const view = {
        ...defaultSourceView(page, 'pjod-projects'),
        predicates: [{ field: 'approval-count', op: 'gte' as const, value: 70 }],
      };
      expect(
        await program.readColumnCandidates({
          sourceId: 'pjod-projects',
          field: 'project-status',
          conditions: new Map(),
          view,
          preload: true,
        }),
      ).toMatchObject({ kind: 'values', totalCount: 2 });
      expect(
        await program.readColumnCandidates({
          sourceId: 'pjod-projects',
          field: 'project-status',
          conditions: new Map(),
          view,
        }),
      ).toMatchObject({ kind: 'values', totalCount: 2 });
      expect(preview.calls).toHaveLength(0);
    } finally {
      program.dispose();
    }
  });
  it('preserves null locally and rejects unverified backend null instead of filtering one page', async (): Promise<void> => {
    expect(
      filterTableRows(
        [{ value: null }, { value: '' }, { value: 0 }],
        [{ field: 'value', op: 'isNull' }],
      ),
    ).toEqual([{ value: null }]);
    const preview = createPagedJoinPreview();
    expect(
      await read(parsed(), preview.dataGateway, {
        sort: [],
        predicates: [{ field: 'project-status', op: 'isNull' }],
      }),
    ).toMatchObject({ status: 'error', error: { code: 'DQE_QUERY_REJECTED' } });
    expect(preview.calls).toHaveLength(0);
  });
});

function nativeReceipt(item: JsonObject): JsonObject {
  const order = dqeRecord(item.order);
  const filter = dqeRecord(item.filter);
  let source = Array.from(
    { length: 80 },
    (
      _,
      index,
    ): {
      项目编号: string;
      项目名称: string;
      审批次数: number;
      项目状态: string;
      合同金额: number;
    } => ({
      项目编号: `P${String(index + 1).padStart(6, '0')}`,
      项目名称: `测试项目${index + 1}`,
      审批次数: 80 - index,
      项目状态: index % 2 !== 0 ? '已关闭' : '进行中',
      合同金额: (index + 1) * 1000,
    }),
  );
  for (const value of Array.isArray(filter.dims) ? filter.dims : []) {
    const predicate = dqeRecord(value);
    source = source.filter(
      (row): boolean =>
        Array.isArray(predicate.dim_value_list) && predicate.dim_value_list.includes(row.项目编号),
    );
  }
  const all = source.map((row): JsonObject => row as JsonObject);
  const field = String(order.order_by_field);
  all.sort(
    (a, b): number => (Number(a[field]) - Number(b[field])) * (order.type === 'desc' ? -1 : 1),
  );
  return {
    code: 'SUCCESS',
    total_count: all.length,
    data: all.slice(Number(order.offset), Number(order.offset) + Number(order.limit)),
  };
}
