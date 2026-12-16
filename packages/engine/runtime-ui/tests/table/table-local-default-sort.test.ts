import { describe, expect, it } from 'vitest';
import document from '../../../../page/fixtures/contract-valid/table-default-sort.json';
import { parsePage } from '@metriccanvas/page';
import {
  type FilterValue,
  initialFilterValues,
  sortTableRows,
  type SortOrders,
} from '@metriccanvas/data-execution/runtime';
import { createTableController } from '../../src/table/controller';
import { prepareTableExport } from '../../src/table/export/prepare';
import {
  deriveRegionSortOrders,
  mergeTableSortOrders,
  tableSortOrdersPending,
} from '../../src/table/sort-orders';
import type { FieldValue } from '@metriccanvas/page/internal';

it('exports the committed default ordering across all pages and preserves explicit clearing', async (): Promise<void> => {
  const result = parsePage(document);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  const page = result.page;
  const table = page.sections[0].components[1];
  if (table.type !== 'table') {
    throw Error('missing table');
  }
  const filters = initialFilterValues(page.filters ?? []);
  const controller = createTableController(
    page,
    (): null => null,
    (): void => {},
    { conditions: (): Map<string, FilterValue> => filters },
  );
  const state = {
    filters,
    tables: { [table.id]: controller.render(table) },
    headerFilters: { [table.id]: controller.headers(table) },
    currentYear: 2026,
  };
  const input = {
    page,
    component: table,
    state,
    queries: new Map(),
    controller: new AbortController(),
    gateway: {
      async fetchData(): Promise<never> {
        throw Error('inline must not query');
      },
    },
  };
  try {
    const snapshot = (await prepareTableExport(input)).main?.snapshot;
    expect(snapshot?.rows.map((row): FieldValue => row['total-score'])).toEqual([
      13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2,
    ]);
    controller.sort(table, []);
    state.tables[table.id] = controller.render(table);
    const cleared = await prepareTableExport({ ...input, controller: new AbortController() });
    expect(cleared.main?.snapshot.rows[0]['total-score']).toBe(9);
    controller.page(table, 1);
    expect(controller.render(table).sort).toEqual([]);
  } finally {
    controller.dispose();
  }
});

describe('named defaultSort order & IOC region bridge (6.150)', (): void => {
  const orderedPageDoc = {
    schemaVersion: '6.150',
    id: 'regional-order-test',
    layout: 'dashboard',
    filters: [
      {
        id: 'region',
        type: 'dimension',
        dimension: 'geo-pc-code',
        label: '区域',
        selection: { mode: 'single' },
        hierarchy: [
          { id: 'geo', dimension: 'geo-pc-code', label: '全球' },
          { id: 'region-dept', dimension: 'region-dept-code', label: '地区部' },
          { id: 'office', dimension: 'rep-office-code', label: '代表处' },
        ],
      },
    ],
    dataSources: {
      regions: {
        fields: {
          'region-dept': { type: 'string', role: 'dimension', label: '区域' },
          score: { type: 'number', role: 'measure', label: '得分' },
        },
        source: {
          type: 'inline',
          rows: [
            { 'region-dept': '拉美地区部', score: 90 },
            { 'region-dept': '历史保留区', score: 80 },
            { 'region-dept': null, score: 70 },
            { 'region-dept': '欧洲地区部', score: 60 },
            { 'region-dept': '中国地区部', score: 95 },
            { 'region-dept': '亚太地区部', score: 85 },
          ],
        },
      },
    },
    sections: [
      {
        id: 'main',
        components: [
          {
            id: 'region-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'regions' },
            props: {
              rowKey: 'region-dept',
              defaultSort: [{ field: 'region-dept', order: 'region-dept' }],
              columns: [
                { field: 'region-dept', title: '区域' },
                { field: 'score', title: '得分', sortable: true },
              ],
              pagination: { mode: 'local', pageSize: 10 },
            },
          },
        ],
      },
    ],
  };

  it('orders matched values first, keeps unmatched in input order, and puts empty values last', (): void => {
    const rows = orderedPageDoc.dataSources.regions.source.rows;
    const orders: SortOrders = {
      'region-dept': ['中国地区部', '亚太地区部', '欧洲地区部', '拉美地区部'],
    };
    const asc = sortTableRows(rows, [{ field: 'region-dept', order: 'region-dept' }], orders);
    expect(asc.map((r): FieldValue => r['region-dept'])).toEqual([
      '中国地区部',
      '亚太地区部',
      '欧洲地区部',
      '拉美地区部',
      '历史保留区',
      null,
    ]);
    const desc = sortTableRows(
      rows,
      [{ field: 'region-dept', order: 'region-dept', direction: 'desc' }],
      orders,
    );
    expect(desc.map((r): FieldValue => r['region-dept'])).toEqual([
      '拉美地区部',
      '欧洲地区部',
      '亚太地区部',
      '中国地区部',
      '历史保留区',
      null,
    ]);
    // Missing order safely preserves original input order.
    const fallback = sortTableRows(
      rows,
      [{ field: 'region-dept', order: 'unknown-order' }],
      orders,
    );
    expect(fallback.map((r): FieldValue => r['region-dept'])).toEqual(
      rows.map((r): string | null => r['region-dept']),
    );
  });

  it('derives built-in region/office orders from OM candidates, lets host override, and gates loading', (): void => {
    const parsed = parsePage(orderedPageDoc);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const table = parsed.page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('missing table');
    }

    expect(tableSortOrdersPending(parsed.page, table, undefined, { status: 'loading' })).toBe(true);
    expect(tableSortOrdersPending(parsed.page, table, undefined, { status: 'unavailable' })).toBe(
      false,
    );
    expect(
      tableSortOrdersPending(
        parsed.page,
        table,
        { 'region-dept': ['中国地区部'] },
        { status: 'loading' },
      ),
    ).toBe(false);

    const candidates = {
      status: 'ready' as const,
      candidates: [
        { level: 'geo', value: '全球', label: '全球' },
        {
          level: 'region-dept',
          value: '中国地区部',
          label: '中国地区部',
          parent: { level: 'geo', value: '全球' },
        },
        {
          level: 'region-dept',
          value: '亚太地区部',
          label: '亚太地区部',
          parent: { level: 'geo', value: '全球' },
        },
        {
          level: 'office',
          value: '北京代表处',
          label: '北京代表处',
          parent: { level: 'region-dept', value: '中国地区部' },
        },
      ],
    };
    const derived = deriveRegionSortOrders(candidates);
    expect(derived).toEqual({
      'region-dept': ['中国地区部', '亚太地区部'],
      'rep-office': ['北京代表处'],
    });
    const merged = mergeTableSortOrders(
      { 'region-dept': ['欧洲地区部', '中国地区部'] },
      candidates,
    );
    expect(merged?.['region-dept']).toEqual(['欧洲地区部', '中国地区部']);
    expect(merged?.['rep-office']).toEqual(['北京代表处']);
  });

  it('acts as baseline order (no header arrow, restores on clear) and freezes function orders on export', async (): Promise<void> => {
    const parsed = parsePage(orderedPageDoc);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('missing table');
    }

    const filters = initialFilterValues(page.filters ?? []);
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      { conditions: (): Map<string, FilterValue> => filters },
    );
    let dynamicRank: Record<string, number> = {
      中国地区部: 0,
      欧洲地区部: 1,
      亚太地区部: 2,
      拉美地区部: 3,
    };
    const sortOrders: SortOrders = {
      'region-dept': (value): number => dynamicRank[String(value)],
    };
    try {
      // Initial render: no header arrow, baseline order applied.
      expect(controller.render(table).sort).toEqual([]);
      const initial = controller.present(
        table,
        orderedPageDoc.dataSources.regions.source.rows,
        true,
        sortOrders,
      );
      expect(initial.rows.map((r): FieldValue => r['region-dept'])).toEqual([
        '中国地区部',
        '欧洲地区部',
        '亚太地区部',
        '拉美地区部',
        '历史保留区',
        null,
      ]);

      // Export captures and freezes the active baseline order.
      const exported = await prepareTableExport({
        page,
        component: table,
        queries: new Map(),
        controller: new AbortController(),
        gateway: {
          async fetchData(): Promise<never> {
            throw Error('inline must not query');
          },
        },
        state: {
          filters,
          tables: { [table.id]: controller.render(table) },
          headerFilters: { [table.id]: controller.headers(table) },
          currentYear: 2026,
          sortOrders,
        },
      });
      dynamicRank = { 拉美地区部: 0 };
      expect(exported.main?.snapshot.rows.map((r): FieldValue => r['region-dept'])).toEqual([
        '中国地区部',
        '欧洲地区部',
        '亚太地区部',
        '拉美地区部',
        '历史保留区',
        null,
      ]);

      // User sort overrides baseline; clearing restores baseline.
      controller.sort(table, [{ field: 'score', direction: 'asc' }]);
      expect(controller.render(table).sort).toEqual([{ field: 'score', direction: 'asc' }]);
      const userSorted = controller.present(
        table,
        orderedPageDoc.dataSources.regions.source.rows,
        true,
        sortOrders,
      );
      expect(userSorted.rows[0]['region-dept']).toBe('欧洲地区部');

      controller.sort(table, []);
      const restored = controller.present(
        table,
        orderedPageDoc.dataSources.regions.source.rows,
        true,
        { 'region-dept': ['中国地区部', '亚太地区部', '欧洲地区部', '拉美地区部'] },
      );
      expect(restored.rows[0]['region-dept']).toBe('中国地区部');
    } finally {
      controller.dispose();
    }
  });
});
