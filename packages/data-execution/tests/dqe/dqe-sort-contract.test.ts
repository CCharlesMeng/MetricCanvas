import type { FieldValue, JsonObject, Row } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import { dqeDefaultSort, stableRowQuery, type EffectiveQuery } from '@metriccanvas/page/internal';
import { parsePage } from '@metriccanvas/page';
import { resolvePageParams } from '@metriccanvas/page';
import { requestBody, responseField } from '../fixtures/dqe-body';
import { createDqeGateway, effectiveDqeItem } from '../../src/dqe/dqe';
import fixture from '../../../page/fixtures/contract-valid/paged-union-page.json';
import sdtMonthly from '../../../../pages/business/report/sdt/business-sdt-report-monthly.json';
import sdtUltimate from '../../../../pages/business/report/sdt/commercial-sdt-efficiency-ultimate-monthly.json';
import { createPageDataExecutor } from '../../src/execute';
import { createUnionPreview } from '../../../../apps/playground/fixtures/decision-opinion/union-gateway';
import { createSourceProgram, defaultSourceView } from '../../src/source-program/session';
import { fixtureValue } from '../fixtures/required';

function query(): EffectiveQuery {
  return {
    language: 'dqe',
    filterValues: [],
    body: {
      dsl_list: [
        { output_dims: ['商务审批人'], output_metrics: ['商审审批人决策次数'], order: {} },
      ],
    },
    fieldMappings: {
      name: { queryField: '商务审批人', type: 'string', role: 'dimension' },
      count: { queryField: '商审审批人决策次数', type: 'number', role: 'measure' },
    },
    pagination: { offset: 0, limit: 200 },
    sort: [{ queryField: '商审审批人决策次数', direction: 'desc' }],
  };
}

describe('metric DQE ordering at the transport boundary', (): void => {
  it('sends the service single-field syntax, preserving the saved definition', async (): Promise<void> => {
    const input = query();
    const before = structuredClone(input);
    const fetchImpl = vi.fn<typeof fetch>(
      async (): Promise<Response> =>
        Response.json({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', data: [], total_count: 0 }],
        }),
    );
    await createDqeGateway({ fetchImpl }).fetchData(input);
    expect(requestBody(fetchImpl.mock.calls[0][1]?.body).dsl_list[0].order).toEqual({
      offset: 0,
      limit: 200,
      order_by_field: '商审审批人决策次数',
      type: 'desc',
    });
    expect(input).toEqual(before);
  });
  it('rejects unsupported multiple rules and saved by arrays before HTTP', async (): Promise<void> => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = createDqeGateway({ fetchImpl });
    const multiple = query();
    fixtureValue(multiple.sort).push({ queryField: '商务审批人', direction: 'asc' });
    await expect(gateway.fetchData(multiple)).rejects.toMatchObject({ code: 'DQE_CONFIG_ERROR' });
    const legacy = query();
    delete legacy.sort;
    legacy.body.dsl_list[0].order = {
      by: [{ field: '商审审批人决策次数', type: 'desc', priority: 1 }],
    };
    await expect(gateway.fetchData(legacy)).rejects.toMatchObject({ code: 'DQE_CONFIG_ERROR' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects the camel-case alias on metric and object requests before HTTP', async (): Promise<void> => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = createDqeGateway({ fetchImpl });
    const input = query();
    delete input.sort;
    input.body.dsl_list[0].order = { orderByField: '商务审批人', type: 'asc' };
    await expect(gateway.fetchData(input)).rejects.toMatchObject({ code: 'DQE_CONFIG_ERROR' });
    input.body.dsl_list[0] = {
      query_type: 'object',
      object_type: 'demo',
      output_fields: ['商务审批人'],
      order: { by: [{ field: '商务审批人', type: 'asc' }] },
    };
    await expect(gateway.fetchData(input)).rejects.toMatchObject({ code: 'DQE_CONFIG_ERROR' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('reads single-field defaults and replaces them atomically on interaction', (): void => {
    const input = query();
    input.body.dsl_list[0].order = { order_by_field: '商务审批人', type: 'asc', limit: 5 };
    expect(dqeDefaultSort(input.body.dsl_list[0])).toEqual([
      { queryField: '商务审批人', direction: 'asc' },
    ]);
    expect(effectiveDqeItem(input).order).toEqual({
      order_by_field: '商审审批人决策次数',
      type: 'desc',
      offset: 0,
      limit: 200,
    });
    delete input.sort;
    expect(effectiveDqeItem(input).order).toEqual({
      order_by_field: '商务审批人',
      type: 'asc',
      offset: 0,
      limit: 200,
    });
  });
  it.each(['asc', 'ASC', 'desc', 'DESC'])(
    'normalizes a saved %s direction at the wire boundary',
    (direction): void => {
      const input = query();
      delete input.sort;
      input.body.dsl_list[0].order = { order_by_field: '商审审批人决策次数', type: direction };
      expect(effectiveDqeItem(input).order).toEqual({
        order_by_field: '商审审批人决策次数',
        type: direction.toLowerCase(),
        offset: 0,
        limit: 200,
      });
    },
  );
  it.each([
    { document: sdtMonthly, count: 15 },
    { document: sdtUltimate, count: 14 },
  ])(
    'executes all saved SDT queries with their real default ordering: $document.id',
    async ({ document, count }): Promise<void> => {
      const resolved = resolvePageParams(document);
      if (!resolved.ok) {
        throw Error('SDT fixture');
      }
      const requests: unknown[] = [];
      const fetchImpl = vi.fn<typeof fetch>(async (_url, init): Promise<Response> => {
        const items = requestBody(init?.body).dsl_list;
        requests.push(...items);
        return Response.json({
          retCode: 'CBC.0000',
          results: items.map((): { code: string; data: never[]; total_count: number } => ({
            code: 'SUCCESS',
            data: [],
            total_count: 0,
          })),
        });
      });
      await createPageDataExecutor({ gateway: createDqeGateway({ fetchImpl }) }).execute(
        resolved.document,
      );
      expect(requests).toHaveLength(count);
      expect(requests).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ order: expect.objectContaining({ type: 'desc' }) }),
        ]),
      );
    },
  );
  it('does not invent a row-key secondary rule for query children', (): void => {
    expect(stableRowQuery(query(), 'name').sort).toEqual(query().sort);
    const input = query();
    delete input.sort;
    expect(stableRowQuery(input, 'name').sort).toEqual([
      { queryField: '商务审批人', direction: 'asc' },
    ]);
  });
  it('merges equal metrics across 1000-row HTTP export batches without requiring name or key ordering', async (): Promise<void> => {
    const parsed = parsePage(fixture);
    if (!parsed.ok) {
      throw Error('fixture');
    }
    const page = parsed.page;
    const preview = createUnionPreview({ generatedCount: 1005 });
    for (const rows of Object.values(preview.data)) {
      rows.reverse();
      for (const row of rows) {
        row.decisionCount = 10;
      }
    }
    const offsets: number[] = [];
    function sortedPage(item: JsonObject): {
      code: string;
      data: Array<Record<string, unknown>>;
      total_count: number;
    } {
      const order = item.order;
      if (!Array.isArray(item.output_dims) || typeof item.output_dims[0] !== 'string') {
        throw new Error('Expected dimensions and query pagination');
      }
      if (!order || typeof order !== 'object' || Array.isArray(order)) {
        throw new Error('Expected dimensions and query pagination');
      }
      if (typeof order.offset !== 'number' || typeof order.limit !== 'number') {
        throw new Error('Expected dimensions and query pagination');
      }
      const member = item.output_dims[0].startsWith('contract_') ? 'contract' : 'commercial';
      expect(order).toMatchObject({
        order_by_field: `${member}_decision_count`,
        type: 'desc',
        limit: 1000,
      });
      expect(order.by).toBeUndefined();
      offsets.push(order.offset);
      const fields = page.dataSources[member].fields;
      const data = preview.data[member]
        .slice(order.offset, order.offset + order.limit)
        .map(
          (row): Row =>
            Object.fromEntries(
              Object.entries(fields).map(([id, field]): [string, FieldValue] => [
                responseField(id, field),
                row[id.slice(member.length + 1)],
              ]),
            ),
        );
      return { code: 'SUCCESS', data, total_count: preview.data[member].length };
    }
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init): Promise<Response> => {
      const body = requestBody(init?.body);
      const results = body.dsl_list.map(sortedPage);
      return Response.json({ retCode: 'CBC.0000', results });
    });
    const program = createSourceProgram(page, { gateway: createDqeGateway({ fetchImpl }) });
    try {
      let actual: unknown[] = [];
      for await (const update of program.read({
        roots: ['opinions'],
        conditions: new Map(),
        views: new Map([['opinions', defaultSourceView(page, 'opinions')]]),
        purpose: 'complete',
      })) {
        expect(update.snapshot.status).toBe('ready');
        if (update.snapshot.status === 'ready') {
          actual = update.snapshot.rows.map((row): FieldValue => row.rowKey);
        }
      }
      const expected = [...preview.data.commercial, ...preview.data.contract].map(
        (row): string => row.rowKey,
      );
      expect(actual).toEqual(expected);
      expect(actual).toHaveLength(2018);
      expect(offsets).toContain(1000);
    } finally {
      program.dispose();
    }
  });
});
