import type { Page, TableComponent } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import type { FilterValues } from '../src/filter-state';
import { diffFilterValueIds, sameFilterValues } from '../src/filter-state/normalize';
import {
  isTableSourceFilterAffected,
  pinnedFilterKey,
  pinnedFollowSourceIds,
  resolvePageTableFilterReset,
  resolveTableFilterReset,
} from '../src/table/filter-reset-policy';

function makeTable(
  id: string,
  main: string,
  extra: { data?: Record<string, string>; props?: Partial<TableComponent['props']> } = {},
): TableComponent {
  return {
    id,
    type: 'table',
    layout: { span: 12 },
    data: { main, ...extra.data },
    props: {
      columns: [{ field: 'name', title: '名称' }],
      ...extra.props,
    },
  };
}

function makePage(
  tables: TableComponent[],
  dataSources: Page['dataSources'],
  filters: Page['filters'] = [],
): Page {
  return {
    schemaVersion: '6.146',
    id: 'table-reset-policy-test',
    layout: 'dashboard',
    filters,
    dataSources,
    sections: [
      {
        id: 'sec',
        components: tables,
      },
    ],
  };
}

describe('filter-reset-policy', (): void => {
  it('diffFilterValueIds and sameFilterValues compare FilterValues structurally regardless of property order', (): void => {
    const left: FilterValues = new Map([
      [
        'period',
        {
          type: 'timeRange',
          from: '2026-01-01',
          to: '2026-01-31',
          mode: 'month',
        },
      ],
      ['region', { type: 'dimension', dimension: 'region', values: ['CN'] }],
    ]);
    const reordered: FilterValues = new Map([
      [
        'period',
        {
          mode: 'month',
          to: '2026-01-31',
          from: '2026-01-01',
          type: 'timeRange',
        },
      ],
      ['region', { type: 'dimension', dimension: 'region', values: ['CN'] }],
    ]);
    const modified: FilterValues = new Map([
      [
        'period',
        {
          type: 'timeRange',
          from: '2026-02-01',
          to: '2026-02-28',
          mode: 'month',
        },
      ],
      ['search', { type: 'search', query: 'cloud' }],
    ]);

    expect(sameFilterValues(left, reordered)).toBe(true);
    expect([...diffFilterValueIds(left, reordered)]).toEqual([]);
    expect(sameFilterValues(left, modified)).toBe(false);
    expect([...diffFilterValueIds(left, modified)].sort()).toEqual([
      'period',
      'region',
      'search',
    ]);
  });

  it('pinnedFilterKey tracks predicates and search while pinnedFollowSourceIds resolves only opt-in slots', (): void => {
    expect(pinnedFilterKey({ predicates: [], search: undefined })).toBe(
      pinnedFilterKey({ predicates: [] }),
    );
    expect(
      pinnedFilterKey({
        predicates: [{ field: 'region', op: 'in', values: ['CN'] }],
      }),
    ).not.toBe(pinnedFilterKey({ predicates: [] }));

    const followTable = makeTable('t-follow', 'orders', {
      data: { pinnedSummary: 'orders_summary' },
      props: {
        pinnedTop: {
          data: 'pinnedSummary',
          followFilters: true,
        },
      },
    });
    const staticPinnedTable = makeTable('t-static', 'orders', {
      data: { pinnedStatic: 'orders_static' },
      props: {
        pinnedTop: {
          data: 'pinnedStatic',
          followFilters: false,
        },
      },
    });
    const page = makePage([followTable, staticPinnedTable], {
      orders: { fields: {}, source: { type: 'inline', rows: [] } },
      orders_summary: { fields: {}, source: { type: 'inline', rows: [] } },
      orders_static: { fields: {}, source: { type: 'inline', rows: [] } },
    });

    expect(pinnedFollowSourceIds(page, 'orders')).toEqual(['orders_summary']);
    expect(pinnedFollowSourceIds(page, 'other')).toEqual([]);
  });

  it('resolveTableFilterReset returns hierarchy only when hierarchy selection filter changes', (): void => {
    const hierarchyTable = makeTable('t-hier', 'hier_src', {
      props: {
        rowExpansion: {
          mode: 'single',
          selection: {
            filter: 'org_filter',
            parentLevel: 'geo',
            parentField: 'geo_code',
            childLevel: 'office',
            parentLookup: {
              source: 'hier_src',
              field: 'geo_code',
              filters: ['org_filter'],
              bindings: { org_filter: { source: 'filter', id: 'org_filter' } },
            },
          },
          data: { type: 'recordList', field: 'children' },
          table: { columns: [{ field: 'name', title: '子项' }] },
        },
      },
    });
    const page = makePage([hierarchyTable], {
      hier_src: { fields: {}, source: { type: 'inline', rows: [] } },
    });

    expect(resolveTableFilterReset(page, hierarchyTable, new Set())).toEqual({
      action: 'none',
      pinnedFollowSourceIds: [],
    });
    expect(resolveTableFilterReset(page, hierarchyTable, new Set(['region']))).toEqual({
      action: 'none',
      pinnedFollowSourceIds: [],
    });
    expect(resolveTableFilterReset(page, hierarchyTable, new Set(['org_filter']))).toEqual({
      action: 'hierarchy',
      pinnedFollowSourceIds: [],
    });
  });

  it('resolveTableFilterReset distinguishes presentation, page, and none actions', (): void => {
    const dynamicColumnTable = makeTable('t-dyn', 'sales', {
      data: { summary: 'sales_pinned' },
      props: {
        columns: [
          {
            field: { byFilter: { filterId: 'metric_mode', cases: { gmv: 'gmv', rev: 'rev' } } },
            title: '指标',
          },
        ],
        pinnedTop: {
          data: 'summary',
          followFilters: true,
        },
      },
    });

    const page = makePage(
      [dynamicColumnTable],
      {
        sales: {
          fields: {},
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{}] },
              filterBindings: { region: { target: 'dimension', queryField: 'region' } },
            },
          },
          compute: [
            {
              op: 'selectField',
              filter: 'currency_mode',
              cases: { cny: 'amount_cny' },
              defaultMode: 'cny',
              output: 'amount',
            },
          ],
        },
        sales_pinned: { fields: {}, source: { type: 'inline', rows: [] } },
      },
      [{ id: 'global_search', type: 'search', label: '搜索' }],
    );

    expect(resolveTableFilterReset(page, dynamicColumnTable, new Set(['metric_mode']))).toEqual({
      action: 'presentation',
      pinnedFollowSourceIds: ['sales_pinned'],
    });
    expect(resolveTableFilterReset(page, dynamicColumnTable, new Set(['region']))).toEqual({
      action: 'page',
      pinnedFollowSourceIds: [],
    });
    expect(resolveTableFilterReset(page, dynamicColumnTable, new Set(['currency_mode']))).toEqual({
      action: 'page',
      pinnedFollowSourceIds: [],
    });
    expect(resolveTableFilterReset(page, dynamicColumnTable, new Set(['global_search']))).toEqual({
      action: 'page',
      pinnedFollowSourceIds: [],
    });
    expect(resolveTableFilterReset(page, dynamicColumnTable, new Set(['unrelated']))).toEqual({
      action: 'none',
      pinnedFollowSourceIds: [],
    });
    expect(isTableSourceFilterAffected(page, 'sales', new Set())).toBe(false);
  });

  it('resolvePageTableFilterReset aggregates presentation resets, pinned follows, direct invalidations, and downstream page resets', (): void => {
    const mainTable = makeTable('t-main', 'sales', {
      data: { summary: 'sales_pinned' },
      props: {
        columns: [
          {
            field: { byFilter: { filterId: 'metric_mode', cases: { a: 'a', b: 'b' } } },
            title: '指标',
          },
        ],
        pinnedTop: {
          data: 'summary',
          followFilters: true,
        },
      },
    });

    const page = makePage([mainTable], {
      sales: {
        fields: {},
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: { dsl_list: [{}] },
            filterBindings: { region: { target: 'dimension', queryField: 'region' } },
          },
        },
      },
      sales_pinned: {
        fields: {},
        source: {
          type: 'query',
          query: { language: 'dqe', body: { dsl_list: [{}] } },
        },
      },
      downstream_detail: {
        fields: {},
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: { dsl_list: [{}] },
            resultBindings: [
              {
                source: 'sales',
                field: 'id',
                target: 'dimension',
                queryField: 'id',
                maxValues: 100,
              },
            ],
          },
        },
      },
    });

    const emptyPlan = resolvePageTableFilterReset(page, new Set());
    expect([...emptyPlan.presentationResetSourceIds]).toEqual([]);
    expect([...emptyPlan.directInvalidationSourceIds]).toEqual([]);
    expect([...emptyPlan.pageResetSourceIds]).toEqual([]);

    const presentationPlan = resolvePageTableFilterReset(page, new Set(['metric_mode']), {
      sourceIds: new Set(['sales', 'sales_pinned', 'downstream_detail']),
    });
    expect([...presentationPlan.presentationResetSourceIds]).toEqual(['sales']);
    expect([...presentationPlan.pinnedFollowSourceIds]).toEqual(['sales_pinned']);
    expect([...presentationPlan.directInvalidationSourceIds].sort()).toEqual([
      'sales',
      'sales_pinned',
    ]);
    expect([...presentationPlan.pageResetSourceIds].sort()).toEqual([
      'downstream_detail',
      'sales',
      'sales_pinned',
    ]);

    const filterPlan = resolvePageTableFilterReset(page, new Set(['region']), {
      sourceIds: new Set(['sales', 'sales_pinned', 'downstream_detail']),
    });
    expect([...filterPlan.presentationResetSourceIds]).toEqual([]);
    expect([...filterPlan.pinnedFollowSourceIds]).toEqual([]);
    expect([...filterPlan.directInvalidationSourceIds].sort()).toEqual([
      'downstream_detail',
      'sales',
    ]);
    expect([...filterPlan.pageResetSourceIds].sort()).toEqual(['downstream_detail', 'sales']);
  });
});
