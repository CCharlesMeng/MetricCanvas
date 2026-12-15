import { describe, expect, it } from 'vitest';
import { parsePage, resolvePageParams } from '@metriccanvas/page';
import type {
  DataSnapshot,
  EffectiveQuery,
  Page,
  Row,
  TableQueryView,
} from '@metriccanvas/page/internal';
import { rowCellFallback } from '@metriccanvas/page/internal';
import fixture from '../../page/fixtures/contract-valid/paged-union-page.json';
import { createUnionPreview } from '../../../apps/playground/fixtures/decision-opinion/union-gateway';
import { createSourceProgram, defaultSourceView } from '../src/source-program/session';
import { createPageDataExecutor } from '../src/execute';
import { sortTableRows } from '../src/table/table-view';
import type {
  ColumnCandidate,
  ColumnCandidatesPage,
  DataGateway,
  DataGatewayResult,
} from '../src/ports';

function page(): Page {
  const result = parsePage(fixture);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
function rows(snapshot: DataSnapshot | undefined): Row[] {
  if (snapshot?.status !== 'ready') {
    throw Error(JSON.stringify(snapshot));
  }
  return snapshot.rows;
}
async function read(
  program: ReturnType<typeof createSourceProgram>,
  p: Page,
  view: Partial<TableQueryView> = {},
  purpose: 'screen' | 'complete' = 'screen',
  signal?: AbortSignal,
  completeReadMaxRows?: number,
) {
  let result: DataSnapshot | undefined;
  for await (const update of program.read({
    roots: ['opinions'],
    conditions: new Map(),
    views: new Map([['opinions', { ...defaultSourceView(p, 'opinions'), ...view }]]),
    purpose,
    signal,
    completeReadMaxRows,
  })) {
    result = update.snapshot;
  }
  return result;
}
describe('pagedUnion through the shared SourceProgram', (): void => {
  it('preserves scalar display evidence across projection, export and captured initial rows', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const evidence = { raw: '原始占比', reason: 'TYPE_MISMATCH' as const };
    const gateway: DataGateway = {
      async fetchData(query, diagnostics, signal) {
        const result = await preview.dataGateway.fetchData(query, diagnostics, signal);
        const index = result.rows.findIndex((row) => row['contract-localRowId'] === '004');
        if (index >= 0) {
          result.cellFallbacks = { [index]: { 'contract-validOpinionRate': evidence } };
        }
        return result;
      },
    };
    const program = createSourceProgram(p, { gateway });
    try {
      for (const purpose of ['screen', 'complete'] as const) {
        const result = await read(program, p, {}, purpose);
        const index = rows(result).findIndex(
          (row) => row.memberId === 'contract' && row.localRowId === '004',
        );
        expect(rowCellFallback(rows(result)[index], 'validOpinionRate')).toEqual(evidence);
        expect(
          result?.status === 'ready' && result.cellFallbacks?.[index]?.validOpinionRate,
        ).toEqual(evidence);
      }
    } finally {
      program.dispose();
    }
    const resolved = resolvePageParams(fixture);
    if (!resolved.ok) {
      throw Error('fixture');
    }
    const output = await createPageDataExecutor({ gateway }).execute(resolved.document);
    const source = output.dataSources.opinions.source;
    if (source.type !== 'pagedUnion') {
      throw Error('union source');
    }
    const initial = source.initial;
    expect(
      'view' in initial! &&
        Object.values(initial.cellFallbacks ?? {}).some(
          (cells) => cells.validOpinionRate?.raw === evidence.raw,
        ),
    ).toBe(true);
  });
  it('maps distinct source fields, interleaves the global first page, and preserves backend ratios', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const result = await read(program, p, { pageSize: 3 });
      expect(rows(result).map((row) => [row.memberId, row.localRowId, row.decisionCount])).toEqual([
        ['commercial', '001', 130],
        ['contract', '001', 120],
        ['commercial', '002', 100],
      ]);
      expect(rows(result)[1].validOpinionRate).toBe(63);
      expect(result).toMatchObject({ totalCount: 8 });
      expect(rows(result)[0].missingNote).toBeNull();
    } finally {
      program.dispose();
    }
  });
  it('keeps identical business records from both sources and uses distinct global identities', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    preview.data.commercial.splice(0, 4, ...structuredClone(preview.data.contract));
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const result = rows(await read(program, p, {}, 'complete'));
      expect(result).toHaveLength(8);
      expect(new Set(result.map((row) => row.rowKey)).size).toBe(8);
      expect(
        result.filter((row) => row.localRowId === '001').map((row) => row.decisionCount),
      ).toEqual([120, 120]);
    } finally {
      program.dispose();
    }
  });
  it('matches an independent whole-population baseline across batches, reverse paging and checkpoint resume', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 530 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    const all = Object.values(preview.data).flat();
    try {
      for (const field of ['decisionCount', 'validOpinionRate']) {
        for (const direction of ['asc', 'desc'] as const) {
          const sort = [{ field, direction }];
          const expected = sortTableRows(all, [
            ...sort,
            { field: 'memberId', direction: 'asc' },
            { field: 'localRowId', direction: 'asc' },
          ]);
          for (const pageIndex of [0, 14, 15, 4, 53]) {
            const result = await read(program, p, { sort, pageSize: 20, pageIndex });
            expect(rows(result).map((row) => [row.memberId, row.localRowId])).toEqual(
              expected
                .slice(pageIndex * 20, pageIndex * 20 + 20)
                .map((row) => [row.memberId, row.localRowId]),
            );
          }
        }
      }
      expect(preview.requests.some((query) => (query.pagination?.offset ?? 0) > 0)).toBe(true);
    } finally {
      program.dispose();
    }
  });
  it('pushes predicates and search before count and paging; constants can exclude a failed source', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0, failMember: 'commercial' });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const result = await read(program, p, {
        predicates: [
          { field: 'businessType', op: 'in', values: ['合同'] },
          { field: 'decisionCount', op: 'gte', value: 100 },
        ],
        search: { fields: ['approver', 'region'], query: '审批人' },
      });
      expect(result).toMatchObject({ totalCount: 3 });
      expect(rows(result).every((row) => row.businessType === '合同')).toBe(true);
      expect(
        preview.requests.every((query) =>
          Object.keys(query.fieldMappings).some((field) => field.startsWith('contract-')),
        ),
      ).toBe(true);
      expect((await read(program, p))?.status).toBe('error');
    } finally {
      program.dispose();
    }
  });
  it('searches literal projections and null never matches a normal value predicate', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const result = await read(program, p, { search: { fields: ['missingNote'], query: '专属' } });
      expect(result).toMatchObject({ totalCount: 4 });
      expect(rows(result).every((row) => row.memberId === 'contract')).toBe(true);
      expect(
        await read(program, p, {
          predicates: [{ field: 'missingNote', op: 'in', values: ['不存在'] }],
        }),
      ).toMatchObject({ status: 'empty', totalCount: 0 });
    } finally {
      program.dispose();
    }
  });
  it('unions full-domain distinct candidates while removing only the candidate column predicate', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const request = {
        sourceId: 'opinions',
        conditions: new Map(),
        view: {
          ...defaultSourceView(p, 'opinions'),
          predicates: [{ field: 'businessType', op: 'in' as const, values: ['合同'] }],
        },
      };
      expect(
        await program.readColumnCandidates({ ...request, field: 'businessType' }),
      ).toMatchObject({ kind: 'values', totalCount: 2 });
      const names = await program.readColumnCandidates({ ...request, field: 'approver' });
      expect(names).toMatchObject({ kind: 'values', totalCount: 3 });
      const missing = await program.readColumnCandidates({
        ...request,
        field: 'missingNote',
        view: defaultSourceView(p, 'opinions'),
      });
      expect(missing).toMatchObject({
        kind: 'values',
        candidates: [{ value: '合同专属说明', label: '合同专属说明' }],
        totalCount: 1,
      });
    } finally {
      program.dispose();
    }
  });
  it('limits source identity candidates to members with matching rows', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const view = defaultSourceView(p, 'opinions');
      view.predicates = [{ field: 'businessType', op: 'in', values: ['合同'] }];
      const result = await program.readColumnCandidates({
        sourceId: 'opinions',
        field: 'memberId',
        conditions: new Map(),
        view,
      });
      expect(result).toEqual({
        kind: 'values',
        totalCount: 1,
        candidates: [{ value: 'contract', label: 'contract' }],
      });
    } finally {
      program.dispose();
    }
  });
  it.each([
    { total: 10001, error: '来源候选超过 10000 项' },
    { total: 201, error: '候选总数变化' },
  ])('rejects inconsistent candidate windows ($error)', async ({ total, error }): Promise<void> => {
    const p = page();
    const gateway: DataGateway = {
      ...createUnionPreview({ generatedCount: 0 }).dataGateway,
      async fetchColumnCandidates({ offset, limit }): Promise<ColumnCandidatesPage> {
        const totalCount = offset ? total + 1 : total;
        const candidates = Array.from(
          { length: Math.min(totalCount - offset, limit) },
          (_, i): ColumnCandidate => ({
            label: String(offset + i),
            value: String(offset + i),
          }),
        );
        return { kind: 'values', candidates, totalCount };
      },
    };
    const program = createSourceProgram(p, { gateway });
    try {
      const request = {
        sourceId: 'opinions',
        field: 'approver',
        conditions: new Map(),
        view: defaultSourceView(p, 'opinions'),
      };
      await expect(program.readColumnCandidates(request)).rejects.toThrow(error);
    } finally {
      program.dispose();
    }
  });
  it('reports unavailable when the gateway cannot supply complete member candidates', async (): Promise<void> => {
    const p = page();
    const { fetchData } = createUnionPreview({ generatedCount: 0 }).dataGateway;
    const program = createSourceProgram(p, { gateway: { fetchData } });
    try {
      const request = {
        sourceId: 'opinions',
        field: 'approver',
        conditions: new Map(),
        view: defaultSourceView(p, 'opinions'),
      };
      expect(await program.readColumnCandidates(request)).toEqual({ kind: 'unavailable' });
    } finally {
      program.dispose();
    }
  });
  it.each<[Partial<TableQueryView>, string]>([
    [{ pageIndex: -1 }, '合并分页范围无效'],
    [{ pageSize: 1001 }, '合并分页范围无效'],
    [{ sort: [{ field: 'missing', direction: 'asc' }] }, '未声明的合并排序字段'],
    [{ predicates: [{ field: 'rowKey', op: 'in', values: ['甲'] }] }, '未声明的合并筛选字段'],
    [{ search: { fields: ['rowKey'], query: '123' } }, '合并搜索必须引用文本投影字段'],
  ])(
    'rejects unsupported union views %j before querying members',
    async (view, message): Promise<void> => {
      const p = page();
      const preview = createUnionPreview({ generatedCount: 0 });
      const program = createSourceProgram(p, { gateway: preview.dataGateway });
      try {
        expect(await read(program, p, view)).toMatchObject({
          status: 'error',
          error: { code: 'DQE_QUERY_REJECTED', message: expect.stringContaining(message) },
        });
        expect(preview.requests).toHaveLength(0);
      } finally {
        program.dispose();
      }
    },
  );
  it('corrects an out-of-range page and produces a valid reusable union initial without executing independent members', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      expect(rows(await read(program, p, { pageIndex: 50, pageSize: 3 }))).toHaveLength(2);
    } finally {
      program.dispose();
    }
    const resolved = resolvePageParams(fixture);
    if (!resolved.ok) {
      throw Error('fixture');
    }
    const output = await createPageDataExecutor({ gateway: preview.dataGateway }).execute(
      resolved.document,
    );
    expect(output.dataSources.opinions.source).toHaveProperty('initial.rows');
    expect(output.dataSources.contract.source).not.toHaveProperty('initial');
    expect(parsePage(output).errors).toEqual([]);
  });
  it('recovers duplicate source keys, missing count, and incompatible ordering through complete sorting', async (): Promise<void> => {
    for (const failure of ['duplicate', 'count', 'order']) {
      const p = page();
      const preview = createUnionPreview({ generatedCount: 0 });
      const gateway: DataGateway = {
        async fetchData(query) {
          const result = await preview.dataGateway.fetchData(query);
          if (failure === 'duplicate' && result.rows[1]) {
            result.rows[1] = result.rows[0];
          }
          if (failure === 'count') {
            delete result.totalCount;
          }
          if (failure === 'order') {
            result.rows.reverse();
          }
          return result;
        },
      };
      const program = createSourceProgram(p, { gateway });
      try {
        expect(await read(program, p)).toMatchObject({
          status: 'ready',
          totalCount: failure === 'duplicate' ? 6 : 8,
          warnings: expect.any(Array),
        });
      } finally {
        program.dispose();
      }
    }
  });
  it('merges all matched Excel rows across sources and preserves bounded complete reads', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 0 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      expect(rows(await read(program, p, { pageIndex: 1, pageSize: 3 }, 'complete'))).toHaveLength(
        8,
      );
    } finally {
      program.dispose();
    }
    const large = createSourceProgram(p, {
      gateway: createUnionPreview({ generatedCount: 5100 }).dataGateway,
    });
    try {
      await expect(read(large, p, {}, 'complete')).rejects.toMatchObject({
        code: 'EXPORT_ROW_LIMIT',
      });
      expect(rows(await read(large, p, {}, 'complete', undefined, Infinity))).toHaveLength(10208);
    } finally {
      large.dispose();
    }
  });
  it('cancels pending source reads without publishing a successful result', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ delayMs: 30 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    const controller = new AbortController();
    const pending = read(program, p, {}, 'screen', controller.signal);
    controller.abort();
    try {
      await expect(pending).rejects.toBeDefined();
    } finally {
      program.dispose();
    }
  });
  it('retries changed counts once, then rebuilds usable results with warnings', async (): Promise<void> => {
    for (const persistent of [false, true]) {
      const p = page();
      const preview = createUnionPreview({ generatedCount: 430 });
      let changes = 0;
      const gateway: DataGateway = {
        async fetchData(query) {
          const result = await preview.dataGateway.fetchData(query);
          if ((query.pagination?.offset ?? 0) > 0 && (persistent || changes === 0)) {
            result.totalCount! += 1;
            changes++;
          }
          return result;
        },
      };
      const program = createSourceProgram(p, { gateway });
      try {
        const result = await read(program, p, { pageIndex: 40 });
        if (persistent) {
          expect(result).toMatchObject({
            status: 'ready',
            totalCount: 868,
            warnings: expect.any(Array),
          });
        } else {
          expect(result).toMatchObject({ status: 'ready', totalCount: 868 });
        }
        expect(changes).toBeGreaterThan(0);
      } finally {
        program.dispose();
      }
    }
  });
  it('isolates ordinary consumers and resumes a checkpoint without dropping its unconsumed buffer', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 430 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      await read(program, p);
      const calls = preview.requests.length;
      const next = rows(await read(program, p, { pageIndex: 1 }));
      expect(preview.requests).toHaveLength(calls);
      const fresh = createSourceProgram(p, { gateway: preview.dataGateway });
      try {
        expect(rows(await read(fresh, p, { pageIndex: 1 }))).toEqual(next);
      } finally {
        fresh.dispose();
      }
      let independent: DataSnapshot | undefined;
      for await (const update of program.read({ roots: ['contract'], conditions: new Map() })) {
        independent = update.snapshot;
      }
      expect(rows(independent)).toHaveLength(434);
    } finally {
      program.dispose();
    }
  });
  it('reads a million-row source through bounded batches and rejects a cold page past the scan limit', async (): Promise<void> => {
    const p = page();
    const calls: number[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<DataGatewayResult> {
        const offset = query.pagination?.offset ?? 0;
        const limit = query.pagination?.limit ?? 200;
        calls.push(limit);
        function syntheticRow(position: number): Row {
          const row: Row = {};
          for (const [field, definition] of Object.entries(query.fieldMappings)) {
            if (definition.type === 'number') {
              row[field] = 1_000_000 - position;
            } else if (field.endsWith('localRowId')) {
              row[field] = String(position).padStart(8, '0');
            } else {
              row[field] = '合成值';
            }
          }
          return row;
        }
        return {
          totalCount: 1_000_000,
          rows: Array.from({ length: limit }, (_, index): Row => syntheticRow(offset + index)),
        };
      },
    };
    const program = createSourceProgram(p, { gateway });
    try {
      expect(await read(program, p)).toMatchObject({ status: 'ready', totalCount: 2_000_000 });
      expect(calls).toEqual([200, 200]);
      expect(await read(program, p, { pageIndex: 6000 })).toMatchObject({
        status: 'error',
        error: { code: 'DQE_QUERY_REJECTED' },
      });
      expect(calls).toHaveLength(2);
    } finally {
      program.dispose();
    }
  });
  it('fetches pagedUnion complete exports in 1000-row batches while keeping screen batches at 200', async (): Promise<void> => {
    const p = page();
    const preview = createUnionPreview({ generatedCount: 1050 });
    const program = createSourceProgram(p, { gateway: preview.dataGateway });
    try {
      const exported = await read(program, p, {}, 'complete');
      expect(rows(exported)).toHaveLength(2108);
      const exportPaginations = preview.requests.map((query) => query.pagination);
      expect(exportPaginations).toEqual([
        { offset: 0, limit: 1000 },
        { offset: 0, limit: 1000 },
        { offset: 1000, limit: 1000 },
        { offset: 1000, limit: 1000 },
      ]);
      preview.requests.length = 0;
      expect(rows(await read(program, p, { pageIndex: 0, pageSize: 20 }, 'screen'))).toHaveLength(
        20,
      );
      expect(preview.requests.map((query) => query.pagination)).toEqual([
        { offset: 0, limit: 200 },
        { offset: 0, limit: 200 },
      ]);
    } finally {
      program.dispose();
    }
  });

  it('links byMember pinnedTop with followFilters: prunes excluded members, pushes predicates/search by queryField, and preserves independence when followFilters is off', async () => {
    const makeDoc = (followFilters?: boolean) => ({
      schemaVersion: '6.144',
      id: 'union-pinned-follow',
      meta: { title: '合并置顶联动' },
      dataSources: {
        biz: {
          fields: {
            approver: {
              type: 'string',
              role: 'dimension',
              queryField: 'approver_name',
              nullable: false,
            },
            total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
            valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver_name'],
                    output_metrics: ['total_cnt', 'valid_cnt'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
        },
        contract: {
          fields: {
            approver: {
              type: 'string',
              role: 'dimension',
              queryField: 'approver_name',
              nullable: false,
            },
            total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
            valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver_name'],
                    output_metrics: ['total_cnt', 'valid_cnt'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
        },
        'biz-sum': {
          fields: {
            total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
            valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['total_cnt', 'valid_cnt'],
                    filter: {
                      dims: [{ dim_name: 'src_tag', dim_value_list: ['biz'] }],
                      metrics: [],
                    },
                    order: {},
                  },
                ],
              },
            },
          },
        },
        'contract-sum': {
          fields: {
            total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
            valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['total_cnt', 'valid_cnt'],
                    filter: {
                      dims: [{ dim_name: 'src_tag', dim_value_list: ['contract'] }],
                      metrics: [],
                    },
                    order: {},
                  },
                ],
              },
            },
          },
        },
        merged: {
          fields: {
            'row-id': { type: 'string', role: 'dimension', nullable: false },
            'source-id': { type: 'string', role: 'dimension', nullable: false },
            approver: { type: 'string', role: 'dimension' },
            bizType: { type: 'string', role: 'dimension' },
            total: { type: 'number', role: 'measure' },
            valid: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'pagedUnion',
            rowKey: 'row-id',
            sourceField: 'source-id',
            members: {
              commercial: {
                source: 'biz',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '商务' },
                  total: { field: 'total' },
                  valid: { field: 'valid' },
                },
              },
              contract: {
                source: 'contract',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '合同' },
                  total: { field: 'total' },
                  valid: { field: 'valid' },
                },
              },
            },
            ordering: {
              default: [{ field: 'total', direction: 'desc' }],
              sortableFields: ['total'],
              nulls: 'last',
            },
            pagination: { pageSize: 20 },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'tbl',
              type: 'table',
              layout: { span: 12 },
              data: {
                main: 'merged',
                'biz-summary': 'biz-sum',
                'contract-summary': 'contract-sum',
              },
              props: {
                rowKey: 'row-id',
                pagination: { mode: 'query' },
                pinnedTop: {
                  byMember: { commercial: 'biz-summary', contract: 'contract-summary' },
                  ...(followFilters !== undefined ? { followFilters } : {}),
                },
                columns: [
                  {
                    field: 'approver',
                    title: '审批人',
                    pinnedTop: { text: '合计' },
                    filterable: { mode: 'select' },
                  },
                  { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                  { field: 'total', title: '总数', pinnedTop: { sum: true } },
                  { field: 'valid', title: '有效', pinnedTop: { sum: 'valid' } },
                ],
              },
            },
          ],
        },
      ],
    });

    const parsedLinked = parsePage(makeDoc(true));
    if (!parsedLinked.ok) {
      throw Error(JSON.stringify(parsedLinked.errors));
    }
    const seen: Array<{
      sourceId: string;
      tableFilters: EffectiveQuery['tableFilters'];
      search: EffectiveQuery['search'];
    }> = [];
    const gateway: DataGateway = {
      async fetchData(query, context) {
        const sourceId = context?.dataSourceIds?.[0] ?? '';
        seen.push({ sourceId, tableFilters: query.tableFilters, search: query.search });
        if (sourceId === 'biz-sum') {
          return { rows: [{ sum_approver: null, total: 100, valid: 80 }], totalCount: 1 };
        }
        if (sourceId === 'contract-sum') {
          return { rows: [{ sum_approver: null, total: 200, valid: 40 }], totalCount: 1 };
        }
        return { rows: [{ approver: '张三', total: 100, valid: 80 }], totalCount: 1 };
      },
    };
    const program = createSourceProgram(parsedLinked.page, { gateway });
    const readPinned = async (view: Partial<TableQueryView>) => {
      const out = new Map<string, DataSnapshot>();
      const views = new Map([
        ['merged', { ...defaultSourceView(parsedLinked.page, 'merged'), ...view }],
      ]);
      for await (const update of program.read({
        roots: ['biz-sum', 'contract-sum'],
        conditions: new Map(),
        views,
      })) {
        out.set(update.sourceId, update.snapshot);
      }
      return out;
    };
    try {
      // Unfiltered: both summaries requested
      const all = await readPinned({});
      expect(all.get('biz-sum')).toMatchObject({ status: 'ready' });
      expect(all.get('contract-sum')).toMatchObject({ status: 'ready' });
      expect(seen.map((s) => s.sourceId).sort()).toEqual(['biz-sum', 'contract-sum']);

      // Filter constant bizType='商务' + dimension approver='张三': contract-sum pruned (no DQE), biz-sum gets queryField pushdown
      seen.length = 0;
      const filtered = await readPinned({
        predicates: [
          { field: 'bizType', op: 'in', values: ['商务'] },
          { field: 'approver', op: 'in', values: ['张三'] },
        ],
      });
      expect(filtered.get('contract-sum')).toEqual({ status: 'empty', totalCount: 0 });
      expect(filtered.get('biz-sum')).toMatchObject({ status: 'ready' });
      expect(seen).toEqual([
        {
          sourceId: 'biz-sum',
          tableFilters: [{ target: 'dimension', queryField: 'approver_name', values: ['张三'] }],
          search: undefined,
        },
      ]);

      // Different approver value must NOT hit previous cache
      seen.length = 0;
      await readPinned({
        predicates: [
          { field: 'bizType', op: 'in', values: ['商务'] },
          { field: 'approver', op: 'in', values: ['李四'] },
        ],
      });
      expect(seen).toEqual([
        {
          sourceId: 'biz-sum',
          tableFilters: [{ target: 'dimension', queryField: 'approver_name', values: ['李四'] }],
          search: undefined,
        },
      ]);

      // Search matching only constant bizType='合同': prunes biz-sum, runs contract-sum without search
      seen.length = 0;
      const searchConst = await readPinned({ search: { fields: ['bizType'], query: '合同' } });
      expect(searchConst.get('biz-sum')).toEqual({ status: 'empty', totalCount: 0 });
      expect(searchConst.get('contract-sum')).toMatchObject({ status: 'ready' });
      expect(seen).toEqual([]); // contract-sum unfiltered query already cached!

      // Search on non-literal approver field pushes mapped queryField search to both members
      seen.length = 0;
      await readPinned({ search: { fields: ['approver'], query: '张' } });
      expect(seen).toHaveLength(2);
      expect(
        seen.every(
          (entry) =>
            entry.search?.queryFields.includes('approver_name') && entry.search?.query === '张',
        ),
      ).toBe(true);
    } finally {
      program.dispose();
    }

    // Without followFilters: neither pruning nor predicate pushdown happens
    const parsedIndependent = parsePage(makeDoc(false));
    if (!parsedIndependent.ok) {
      throw Error(JSON.stringify(parsedIndependent.errors));
    }
    seen.length = 0;
    const independent = createSourceProgram(parsedIndependent.page, { gateway });
    try {
      const out = new Map<string, DataSnapshot>();
      const views = new Map([
        [
          'merged',
          {
            ...defaultSourceView(parsedIndependent.page, 'merged'),
            predicates: [
              { field: 'bizType', op: 'in' as const, values: ['商务'] },
              { field: 'approver', op: 'in' as const, values: ['张三'] },
            ],
          },
        ],
      ]);
      for await (const update of independent.read({
        roots: ['biz-sum', 'contract-sum'],
        conditions: new Map(),
        views,
      })) {
        out.set(update.sourceId, update.snapshot);
      }
      expect(out.get('biz-sum')).toMatchObject({ status: 'ready' });
      expect(out.get('contract-sum')).toMatchObject({ status: 'ready' });
      expect(
        seen.every((entry) => entry.tableFilters === undefined && entry.search === undefined),
      ).toBe(true);
    } finally {
      independent.dispose();
    }
  });
});
