import { expect, it, vi } from 'vitest';
import document from '../../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { parsePage } from '@metriccanvas/page';
import type { DataSnapshot, EffectiveQuery, TableComponent } from '@metriccanvas/page/internal';
import { createContractPreviewGateway } from '../../../../../apps/playground/fixtures/contract-closure-search';
import { initialFilterValues } from '../../../../../packages/data-execution/src/runtime';
import { orchestrate } from '../../../runtime/src/orchestrator';
import { createTableController } from '../../src/table/controller';
import { requiredFixture } from '../../../runtime/tests/required-fixture';
import type { FilterValue } from '@metriccanvas/data-execution/runtime';
import type { PageSnapshotStream } from '../../../runtime/src';
import type { DataGatewayResult } from '@metriccanvas/data-execution';

interface RowMatcher {
  asymmetricMatch: (value: unknown) => boolean;
  toAsymmetricMatcher: () => string;
}

it('pauses B ordering during A search, paginates the search, and atomically restores B default on clear', async (): Promise<void> => {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const section = requiredFixture(
    parsed.page.sections.find((item): boolean => item.id === 'paged-join-search'),
    'paged-join-search',
  );
  const page = { ...parsed.page, sections: [section] };
  const table = section.components.find(
    (component): component is TableComponent => component.type === 'table',
  );
  if (table?.type !== 'table') {
    throw Error('table');
  }
  const now = new Date('2026-11-11T00:00:00+08:00');
  const calls: EffectiveQuery[] = [];
  const base = createContractPreviewGateway();
  const stream = orchestrate(
    page,
    {
      fetchColumnCandidates: base.fetchColumnCandidates,
      async fetchData(query, context, signal): Promise<DataGatewayResult> {
        calls.push(structuredClone(query));
        return base.fetchData(query, context, signal);
      },
    },
    undefined,
    undefined,
    undefined,
    { now },
  );
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
    { conditions: (): Map<string, FilterValue> => initialFilterValues(page.filters ?? [], now) },
  );
  const root = table.data.main;
  function snapshot(): DataSnapshot | undefined {
    return stream.captureRawSnapshots().get(root);
  }
  try {
    await vi.waitFor((): void =>
      expect(snapshot()).toMatchObject({ status: 'ready', totalCount: 36 }),
    );
    controller.candidateBinding(table).oncandidateopen('owner-name', true);
    await vi.waitFor((): void =>
      expect(controller.candidateBinding(table).columnCandidates['owner-name'].status).toBe(
        'ready',
      ),
    );
    controller.page(table, 1);
    await vi.waitFor((): void =>
      expect(snapshot()).toMatchObject({
        status: 'ready',
        rows: [
          { 'contract-code': 'HT-202611-0026' },
          ...Array.from({ length: 9 }, (): RowMatcher => expect.anything()),
        ],
      }),
    );
    const beforeSearch = calls.length;
    controller.search(table, '00');
    expect((): void => controller.syncCandidates()).not.toThrow();
    expect(stream.getQueryView(root)).toMatchObject({
      pageIndex: 0,
      sort: [],
      search: { query: '00' },
    });
    expect(controller.render(table).pausedFields).toContain('eflow-create-time');
    await vi.waitFor((): void => expect(calls).toHaveLength(beforeSearch + 2));
    expect(calls[beforeSearch].search?.queryFields).toEqual(['合同编码']);
    controller.sort(table, [{ field: 'eflow-create-time', direction: 'asc' }]);
    expect(controller.render(table).operationNotice).toContain('搜索期间');
    expect(stream.getQueryView(root)?.sort).toEqual([]);
    controller.page(table, 1);
    await vi.waitFor((): void => expect(calls).toHaveLength(beforeSearch + 4));
    expect(stream.getQueryView(root)).toMatchObject({ pageIndex: 1, search: { query: '00' } });
    const beforeClear = calls.length;
    controller.search(table, '');
    expect(stream.getQueryView(root)).toMatchObject({
      pageIndex: 0,
      sort: [{ field: 'eflow-create-time', direction: 'desc' }],
    });
    expect(controller.render(table).pausedFields).toEqual([]);
    await vi.waitFor((): void => {
      const restored = snapshot();
      expect(restored?.status).toBe('ready');
      if (restored?.status === 'ready') {
        expect(restored.rows[0]['contract-code']).toBe('HT-202611-0036');
      }
    });
    expect(calls.length - beforeClear).toBeLessThanOrEqual(2);
    expect(calls.slice(beforeClear).every((query): boolean => query.search === undefined)).toBe(
      true,
    );
    expect(controller.render(table).operationNotice).toBeUndefined();
  } finally {
    controller.dispose();
    stop();
  }
});
