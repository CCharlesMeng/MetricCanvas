import { supportedVersions } from '@metriccanvas/page';
import type { FieldValue, EffectiveQuery, TableComponent } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import { resolveMetricScrollTarget } from '../../src/component-dispatch/metric-row-action';
import { createLifecycleHarness } from './harness';
import { type FixtureBatch, requiredFixture } from '../../../runtime/tests/required-fixture';

type BusinessRows = FixtureBatch<{ id: string; bizType: string; total: number }>;
type ApproverRows = FixtureBatch<{ approver: string; total: number }>;

describe('surface/page-lifecycle', (): void => {
  it('applies local filterTable from metricCard idempotently without navigating or mutating URL', async (): Promise<void> => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({
      withPresentation: true,
      navigation: { navigate, replaceSearch },
    });
    const doc = {
      schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
      id: 'metric-filter-local',
      layout: 'dashboard',
      meta: { title: 'Local Metric Filter' },
      dataSources: {
        summary: {
          fields: {
            bizCount: { type: 'number', role: 'measure', label: '商务次数' },
            contractCount: { type: 'number', role: 'measure', label: '合同次数' },
          },
          source: { type: 'inline', rows: [{ bizCount: 2, contractCount: 1 }] },
        },
        detail: {
          fields: {
            id: { type: 'string', role: 'dimension', label: '编号' },
            area: { type: 'string', role: 'dimension', label: '区域' },
            bizType: { type: 'string', role: 'dimension', label: '类型' },
          },
          source: {
            type: 'inline',
            rows: [
              { id: 'r1', area: '东区', bizType: '商务' },
              { id: 'r2', area: '东区', bizType: '合同' },
              { id: 'r3', area: '西区', bizType: '商务' },
              { id: 'r4', area: '东区', bizType: '交付' },
            ],
          },
        },
      },
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'kpi-1',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: {
                rows: [
                  {
                    label: '商务',
                    valueField: 'bizCount',
                    action: {
                      on: 'click',
                      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
                    },
                  },
                ],
                secondaryRows: [
                  {
                    label: '合同',
                    valueField: 'contractCount',
                    action: {
                      on: 'click',
                      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['合同'] },
                    },
                  },
                ],
              },
            },
            {
              id: 'tbl-1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              props: {
                pagination: { mode: 'local', pageSize: 1 },
                columns: [
                  { field: 'id', title: '编号' },
                  { field: 'area', title: '区域', filterable: { mode: 'select' } },
                  {
                    field: 'bizType',
                    title: '类型',
                    enumValues: [
                      { value: '商务', label: '商务' },
                      { value: '合同', label: '合同' },
                      { value: '交付', label: '交付' },
                    ],
                    filterable: {
                      mode: 'select',
                      showSelectAll: true,
                      allBehavior: 'unrestricted',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    await h.lifecycle.run(
      doc,
      undefined,
      '',
      { navigate, replaceSearch },
      (e): number => h.events.push(e),
      'rev-local',
      undefined,
    );
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    const state = h.getState();
    if (state.pageState.phase !== 'ready') {
      return;
    }
    const table = state.pageState.page.sections[0].components[1] as TableComponent;
    const controller = requiredFixture(h.lifecycle.currentTableController, 'active table');
    const rawRows = state.snapshots.get('detail');
    expect(rawRows?.status).toBe('ready');
    if (rawRows?.status !== 'ready') {
      return;
    }

    controller.header(table, 'area', { mode: 'select', values: ['东区'] });
    controller.header(table, 'bizType', {
      mode: 'select',
      values: ['商务', '合同', '交付'],
      all: true,
    });
    controller.page(table, 1);
    expect(h.getState().tableViews['tbl-1']?.pageIndex).toBe(1);

    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.events.some((event): boolean => event.type === 'navigate' || event.type === 'tab-change')).toBe(
      false,
    );
    expect(h.getState().tableViews['tbl-1']).toMatchObject({
      pageIndex: 0,
      headerFilters: {
        area: { mode: 'select', values: ['东区'] },
        bizType: { mode: 'select', values: ['商务'] },
      },
    });
    expect(h.getState().appliedTableHeaderFilters['tbl-1']?.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row): FieldValue => row.id)).toEqual(['r1']);

    // Idempotent repeated click keeps selection active instead of toggling off.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-1']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row): FieldValue => row.id)).toEqual(['r1']);

    // Clicking another metric row replaces bizType selection.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['合同'] },
    });
    expect(h.getState().tableViews['tbl-1']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['合同'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row): FieldValue => row.id)).toEqual(['r2']);
    h.lifecycle.dispose();
  });

  it('switches tab before filtering remote query table and filters pagedUnion table from metricCard', async (): Promise<void> => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({
      withPresentation: true,
      navigation: { navigate, replaceSearch },
    });
    const doc = {
      schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
      id: 'metric-filter-remote',
      layout: 'dashboard',
      meta: { title: 'Remote Metric Filter' },
      dataSources: {
        summary: {
          fields: { count: { type: 'number', role: 'measure', label: '数量' } },
          source: { type: 'inline', rows: [{ count: 10 }] },
        },
        orders: {
          fields: {
            id: { type: 'string', role: 'dimension', queryField: 'id' },
            bizType: { type: 'string', role: 'dimension', queryField: 'biz_type' },
            total: { type: 'number', role: 'measure', queryField: 'total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['id', 'biz_type'],
                    output_metrics: ['total'],
                    filter: { dims: [], metrics: [] },
                    order: { offset: 0, limit: 10 },
                  },
                ],
              },
            },
          },
        },
        'biz-part': {
          fields: {
            approver: {
              type: 'string',
              role: 'dimension',
              nullable: false,
              queryField: 'approver',
            },
            total: { type: 'number', role: 'measure', queryField: 'biz_total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver'],
                    output_metrics: ['biz_total'],
                  },
                ],
              },
            },
          },
        },
        'contract-part': {
          fields: {
            approver: {
              type: 'string',
              role: 'dimension',
              nullable: false,
              queryField: 'approver',
            },
            total: { type: 'number', role: 'measure', queryField: 'contract_total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver'],
                    output_metrics: ['contract_total'],
                  },
                ],
              },
            },
          },
        },
        merged: {
          fields: {
            rowId: { type: 'string', role: 'dimension', nullable: false },
            sourceId: { type: 'string', role: 'dimension', nullable: false },
            approver: { type: 'string', role: 'dimension' },
            bizType: { type: 'string', role: 'dimension' },
            total: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'pagedUnion',
            rowKey: 'rowId',
            sourceField: 'sourceId',
            members: {
              commercial: {
                source: 'biz-part',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '商务' },
                  total: { field: 'total' },
                },
              },
              contract: {
                source: 'contract-part',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '合同' },
                  total: { field: 'total' },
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
              id: 'kpi-remote',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: {
                rows: [
                  {
                    label: '商务明细',
                    valueField: 'count',
                    action: {
                      on: 'click',
                      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
                      filterTable: {
                        componentId: 'detail-table',
                        field: 'bizType',
                        values: ['商务'],
                      },
                    },
                  },
                ],
              },
            },
            {
              id: 'detail-tabs',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                defaultTab: 'overview',
                initialTabUrlParam: 'tab',
                tabs: [
                  {
                    id: 'overview',
                    label: '总览',
                    components: [
                      {
                        id: 'union-table',
                        type: 'table',
                        layout: { span: 12 },
                        data: { main: 'merged' },
                        props: {
                          rowKey: 'rowId',
                          pagination: { mode: 'query' },
                          columns: [
                            { field: 'approver', title: '审批人' },
                            {
                              field: 'bizType',
                              title: '类型',
                              enumValues: [
                                { value: '商务', label: '商务' },
                                { value: '合同', label: '合同' },
                              ],
                              filterable: { mode: 'select' },
                            },
                            { field: 'total', title: '次数' },
                          ],
                        },
                      },
                    ],
                  },
                  {
                    id: 'detail',
                    label: '订单明细',
                    components: [
                      {
                        id: 'detail-table',
                        type: 'table',
                        layout: { span: 12 },
                        data: { main: 'orders' },
                        props: {
                          pagination: { mode: 'query' },
                          columns: [
                            { field: 'id', title: '订单号' },
                            {
                              field: 'bizType',
                              title: '类型',
                              enumValues: [
                                { value: '商务', label: '商务' },
                                { value: '合同', label: '合同' },
                              ],
                              filterable: { mode: 'select' },
                            },
                            { field: 'total', title: '金额' },
                          ],
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const queries: Array<{ id: string; query: EffectiveQuery }> = [];
    const gateway = {
      async fetchData(query: EffectiveQuery): Promise<BusinessRows | ApproverRows> {
        const rawMetrics = query.body?.dsl_list[0]?.output_metrics;
        const metrics = Array.isArray(rawMetrics) ? rawMetrics : [];
        let id: 'orders' | 'biz-part' | 'contract-part';
        if (metrics.includes('total')) {
          id = 'orders';
        } else if (metrics.includes('biz_total')) {
          id = 'biz-part';
        } else {
          id = 'contract-part';
        }
        queries.push({ id, query });
        if (id === 'orders') {
          return {
            rows: [{ id: 'o1', bizType: '商务', total: 100 }],
            totalCount: 1,
          };
        }
        if (id === 'biz-part') {
          return { rows: [{ approver: '张三', total: 12 }], totalCount: 1 };
        }
        return { rows: [{ approver: '李四', total: 8 }], totalCount: 1 };
      },
    };

    await h.lifecycle.run(
      doc,
      gateway,
      '',
      { navigate, replaceSearch },
      (e): number => h.events.push(e),
      'rev-remote',
      undefined,
    );
    expect(h.getState().pageState.phase, JSON.stringify(h.getState().pageState)).toBe('ready');
    await expect.poll((): boolean => !h.getState().initializing).toBe(true);
    await expect.poll((): boolean => h.getState().snapshots.get('merged')?.status === 'ready').toBe(true);

    // 1. Pure filterTable on pagedUnion table keeps only commercial member without URL change.
    const beforeUnionQueries = queries.length;
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      filterTable: { componentId: 'union-table', field: 'bizType', values: ['商务'] },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.getState().tableViews['union-table']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    await expect
      .poll(
        (): boolean =>
          queries.length > beforeUnionQueries &&
          h.getState().snapshots.get('merged')?.status === 'ready',
      )
      .toBe(true);
    const mergedSnap = h.getState().snapshots.get('merged');
    expect(mergedSnap?.status === 'ready' && mergedSnap.rows.map((r): FieldValue => r.bizType)).toEqual([
      '商务',
    ]);

    // 2. Combined selectTab + filterTable activates detail tab and queries orders with bizType=['商务'].
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tabSelections['detail-tabs']).toBe('detail');
    expect(navigate).not.toHaveBeenCalled();
    expect(h.getState().tableViews['detail-table']).toMatchObject({
      pageIndex: 0,
      headerFilters: { bizType: { mode: 'select', values: ['商务'] } },
    });
    await expect
      .poll((): boolean =>
        queries.some(
          (entry): boolean | undefined =>
            entry.id === 'orders' &&
            entry.query.tableFilters?.some(
              (rule): boolean =>
                rule.target === 'dimension' &&
                rule.queryField === 'biz_type' &&
                JSON.stringify(rule.values) === JSON.stringify(['商务']),
            ),
        ),
      )
      .toBe(true);

    const afterCombinedCount = queries.filter((entry): boolean => entry.id === 'orders').length;
    // Repeated click on same metric value stays idempotent without issuing an extra query.
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['detail-table']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(queries.filter((entry): boolean => entry.id === 'orders').length).toBe(afterCombinedCount);
    h.lifecycle.dispose();
  });

  it('blocks metricCard filterTable when source card or target table is disabled or target column is hidden', async (): Promise<void> => {
    const h = createLifecycleHarness({ withPresentation: true });
    const doc = {
      schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
      id: 'metric-filter-gated',
      layout: 'dashboard',
      meta: { title: 'Gated Metric Filter' },
      filters: [
        {
          id: 'mode',
          type: 'dimension',
          dimension: 'mode',
          label: '模式',
          default: ['a'],
        },
      ],
      dataSources: {
        summary: {
          fields: { count: { type: 'number', role: 'measure', label: '次数' } },
          source: { type: 'inline', rows: [{ count: 3 }] },
        },
        detail: {
          fields: {
            bizType: { type: 'string', role: 'dimension', label: '类型' },
            channel: { type: 'string', role: 'dimension', label: '渠道' },
          },
          source: { type: 'inline', rows: [{ bizType: '商务', channel: '线上' }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'kpi-enabled',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: { rows: [{ label: '有效', valueField: 'count' }] },
            },
            {
              id: 'kpi-disabled',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              visibleWhen: { filter: 'mode', part: 'values', op: 'containsAny', values: ['b'] },
              props: { rows: [{ label: '禁用', valueField: 'count' }] },
            },
            {
              id: 'tbl-enabled',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              props: {
                columns: [
                  { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                  {
                    field: 'channel',
                    title: '渠道',
                    visibleWhen: {
                      filter: 'mode',
                      part: 'values',
                      op: 'containsAny',
                      values: ['b'],
                    },
                    filterable: { mode: 'select' },
                  },
                ],
              },
            },
            {
              id: 'tbl-disabled',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              visibleWhen: { filter: 'mode', part: 'values', op: 'containsAny', values: ['b'] },
              props: {
                columns: [{ field: 'bizType', title: '类型', filterable: { mode: 'select' } }],
              },
            },
          ],
        },
      ],
    };

    // Before page is ready, runMetricRowAction is a safe no-op.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'bizType', values: ['商务'] },
    });

    await h.lifecycle.run(
      doc,
      undefined,
      '',
      undefined,
      (e): number => h.events.push(e),
      'rev-gate',
      undefined,
    );
    expect(h.getState().pageState.phase, JSON.stringify(h.getState().pageState)).toBe('ready');
    await expect.poll((): boolean => !h.getState().initializing).toBe(true);

    // Disabled source metric card cannot trigger filterTable.
    h.lifecycle.runMetricRowAction('kpi-disabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-enabled']?.headerFilters).toEqual({});

    // Disabled target table cannot be filtered.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-disabled', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-disabled']?.headerFilters).toEqual({});

    // Conditionally hidden column cannot be filtered.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'channel', values: ['线上'] },
    });
    expect(h.getState().tableViews['tbl-enabled']?.headerFilters).toEqual({});

    h.lifecycle.dispose();
  });

  it('dispatches metricCard scrollTo action without URL mutation and prioritizes component on ambiguous IDs', async (): Promise<void> => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({ navigation: { navigate, replaceSearch } });
    const doc = {
      schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
      id: 'metric-scroll-runtime',
      layout: 'dashboard',
      meta: { title: 'Metric Scroll Runtime' },
      dataSources: {
        kpi: {
          fields: { count: { type: 'number', role: 'measure' } },
          source: { type: 'inline', rows: [{ count: 5 }] },
        },
        details: {
          fields: { name: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ name: '项目甲' }] },
        },
      },
      sections: [
        {
          id: 'top-section',
          components: [
            {
              id: 'kpi-1',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'kpi' },
              props: {
                rows: [
                  {
                    label: '超期数',
                    valueField: 'count',
                    action: { on: 'click', scrollTo: 'shared-id' },
                  },
                ],
              },
            },
          ],
        },
        {
          id: 'shared-id',
          components: [
            {
              id: 'shared-id',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                defaultTab: 'overview',
                tabs: [
                  {
                    id: 'overview',
                    label: '概览',
                    component: {
                      id: 'overview-text',
                      type: 'text',
                      layout: { span: 12 },
                      props: { body: '说明' },
                    },
                  },
                  {
                    id: 'list',
                    label: '明细',
                    component: {
                      id: 'nested-table',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'details' },
                      props: { columns: [{ field: 'name', title: '名称' }] },
                    },
                  },
                ],
              },
            },
          ],
        },
        {
          id: 'footer-section',
          components: [
            {
              id: 'footer-note',
              type: 'text',
              layout: { span: 12 },
              props: { body: '底部' },
            },
          ],
        },
      ],
    };

    await h.lifecycle.run(
      doc,
      undefined,
      '',
      { navigate, replaceSearch },
      (e): number => h.events.push(e),
      'rev-scroll',
      undefined,
    );
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    const pageState = h.getState().pageState;
    expect(pageState.phase).toBe('ready');
    if (pageState.phase !== 'ready') {
      return;
    }

    // 1. Ambiguous ID resolves to component first and marks ambiguous=true (no runtime error).
    expect(resolveMetricScrollTarget(pageState.page, 'shared-id')).toEqual({
      kind: 'component',
      sectionId: 'shared-id',
      hostComponentId: 'shared-id',
      componentId: 'shared-id',
      ambiguous: true,
    });
    // 2. Nested component inside tabContainer resolves to its host component and tabTarget in the section.
    expect(resolveMetricScrollTarget(pageState.page, 'nested-table')).toEqual({
      kind: 'component',
      sectionId: 'shared-id',
      hostComponentId: 'shared-id',
      componentId: 'nested-table',
      tabTarget: { componentId: 'shared-id', tabId: 'list' },
      ambiguous: false,
    });
    // 3. Section-only ID resolves to section.
    expect(resolveMetricScrollTarget(pageState.page, 'footer-section')).toEqual({
      kind: 'section',
      sectionId: 'footer-section',
      ambiguous: false,
    });

    // 4. Pure scrollTo triggers scrollToTarget without navigation or URL rewrite.
    h.lifecycle.runMetricRowAction('kpi-1', { on: 'click', scrollTo: 'footer-section' });
    expect(h.scrollToTarget).toHaveBeenLastCalledWith(pageState.page, 'footer-section', 'kpi-1');
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();

    // 5. Combined selectTab + scrollTo switches tab and scrolls to target.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      selectTab: { componentId: 'shared-id', tabId: 'list' },
      scrollTo: 'nested-table',
    });
    expect(h.getState().tabSelections['shared-id']).toBe('list');
    expect(h.scrollToTarget).toHaveBeenLastCalledWith(pageState.page, 'nested-table', 'kpi-1');
    h.lifecycle.dispose();
  });
});
