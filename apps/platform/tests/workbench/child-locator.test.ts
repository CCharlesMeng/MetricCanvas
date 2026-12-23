import { versionPolicy } from '@metriccanvas/page';
import { describe, expect, it } from 'vitest';
import {
  componentDataSlots,
  detachDataSourceForComponent,
} from '../../src/lib/workbench/data-studio/data-source-studio';
import {
  breadcrumbSegments,
  compositeToolbarBoundary,
  locatorOfAnyComponent,
  outlineChildrenMap,
  relocateComponentLocator,
  resolveAuthoringNode,
} from '../../src/lib/workbench/editing/child-locator';
import {
  createCanvasAuthoringDraft,
  deleteChildItem,
  editComponent,
  moveChildItem,
  moveComponent,
  type ComponentLocator,
} from '../../src/lib/workbench/editing/document-edit';
import {
  applySchemaScalarEdit,
  editIocHeader,
  editIocHeaderControl,
} from '../../src/lib/workbench/editing/schema-editor';

function buildParentChildFixture(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'parent-child-demo',
    layout: 'dashboard',
    meta: { title: '父子组件测试页' },
    filters: [
      {
        id: 'biz-line',
        type: 'dimension',
        dimension: 'biz_line',
        label: '业务线',
        default: ['cloud'],
      },
      {
        id: 'product-type',
        type: 'dimension',
        dimension: 'product_type',
        label: '产品类型',
        default: ['saas'],
      },
      {
        id: 'card-dim-1',
        type: 'dimension',
        dimension: 'card_dim_1',
        label: '卡内维度一',
        default: ['a'],
      },
      {
        id: 'card-dim-2',
        type: 'dimension',
        dimension: 'card_dim_2',
        label: '卡内维度二',
        default: ['x'],
      },
    ],
    dataSources: {
      'sales-summary': {
        fields: {
          amount: {
            type: 'number',
            role: 'measure',
            nullable: false,
            label: '销售额',
            queryField: 'amount',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            filterBindings: {
              'card-dim-1': { target: 'dimension', queryField: 'card_dim_1' },
              'card-dim-2': { target: 'dimension', queryField: 'card_dim_2' },
            },
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['amount'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
          initial: {
            capturedAt: '2026-12-23T00:00:00Z',
            rows: [{ amount: 1200 }],
          },
        },
      },
    },
    sections: [
      {
        id: 'sec-header',
        container: 'plain',
        components: [
          {
            id: 'main-header',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              identity: { title: '经营总览' },
              components: [
                { id: 'ctrl-period', type: 'periodFilter', props: { label: '统计期间' } },
                { id: 'ctrl-biz', type: 'filterControl', props: { filterId: 'biz-line' } },
                { id: 'ctrl-key', type: 'keyOfficeFilter', props: { label: '重点代表处' } },
              ],
            },
          },
        ],
      },
      {
        id: 'sec-body',
        title: '核心指标区',
        components: [
          {
            id: 'comp-card',
            type: 'compositeCard',
            layout: { span: 12 },
            props: {
              title: '综合分析卡片',
              filterLayout: 'toolbar',
              components: [
                {
                  id: 'card-filter-1',
                  type: 'filterGroup',
                  layout: { span: 6 },
                  props: {
                    filterId: 'card-dim-1',
                    options: [
                      { value: 'a', label: 'A' },
                      { value: 'b', label: 'B' },
                    ],
                  },
                },
                {
                  id: 'card-filter-2',
                  type: 'filterGroup',
                  layout: { span: 6 },
                  props: {
                    filterId: 'card-dim-2',
                    options: [
                      { value: 'x', label: 'X' },
                      { value: 'y', label: 'Y' },
                    ],
                  },
                },
                {
                  id: 'card-kpi',
                  type: 'metricCard',
                  layout: { span: 6 },
                  data: { main: 'sales-summary' },
                  props: {
                    title: '嵌套指标卡',
                    rows: [{ label: '销售额', valueField: 'amount' }],
                  },
                },
                {
                  id: 'card-note',
                  type: 'metricCard',
                  layout: { span: 6 },
                  data: { main: 'sales-summary' },
                  props: {
                    title: '嵌套补充指标',
                    rows: [{ label: '补充额', valueField: 'amount' }],
                  },
                },
              ],
            },
          },
          {
            id: 'tabs-card',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              title: '明细标签容器',
              defaultTab: 'tab-1',
              contentLayout: 'grid',
              tabs: [
                {
                  id: 'tab-1',
                  label: '概览页签',
                  components: [
                    {
                      id: 'tab-kpi',
                      type: 'metricCard',
                      layout: { span: 6 },
                      data: { main: 'sales-summary' },
                      props: {
                        title: '页签指标卡',
                        rows: [{ label: '总额', valueField: 'amount' }],
                      },
                    },
                    {
                      id: 'tab-text',
                      type: 'text',
                      layout: { span: 6 },
                      props: { title: '页签备注', body: '页签内容' },
                    },
                  ],
                },
                {
                  id: 'tab-2',
                  label: '说明页签',
                  components: [
                    {
                      id: 'tab2-text',
                      type: 'text',
                      layout: { span: 12 },
                      props: { title: '二号说明', body: '二号内容' },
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
}

describe('parent-child authoring locator, reordering, and editing', (): void => {
  it('reorders and edits iocHeader controls while preserving mixed order', (): void => {
    const created = createCanvasAuthoringDraft(buildParentChildFixture());
    expect(created.ok ? '' : created.message).toBe('');
    if (!created.ok) {
      return;
    }

    const periodLoc: ComponentLocator = {
      sectionId: 'sec-header',
      componentId: 'main-header',
      childPath: [{ kind: 'header-control', id: 'ctrl-period' }],
    };
    const bizLoc: ComponentLocator = {
      sectionId: 'sec-header',
      componentId: 'main-header',
      childPath: [{ kind: 'header-control', id: 'ctrl-biz' }],
    };
    const keyLoc: ComponentLocator = {
      sectionId: 'sec-header',
      componentId: 'main-header',
      childPath: [{ kind: 'header-control', id: 'ctrl-key' }],
    };

    // Reorder ctrl-period from index 0 to index 2.
    const moved = moveChildItem(created.draft, periodLoc, 2);
    expect(moved.ok).toBe(true);
    if (!moved.ok) {
      return;
    }
    const afterIds = (
      (
        moved.draft.pageDocument.sections as Array<{
          components: Array<{ props: { components: Array<{ id: string }> } }>;
        }>
      )[0].components[0].props.components
    ).map((c): string => c.id);
    expect(afterIds).toEqual(['ctrl-biz', 'ctrl-key', 'ctrl-period']);

    // Adding another page filter appends without clobbering mixed order.
    const toggled = editIocHeader(
      moved.draft,
      { sectionId: 'sec-header', componentId: 'main-header' },
      { filterIds: ['biz-line', 'product-type'] },
    );
    expect(toggled.ok).toBe(true);
    if (!toggled.ok) {
      return;
    }
    const afterToggleIds = (
      (
        toggled.draft.pageDocument.sections as Array<{
          components: Array<{ props: { components: Array<{ id: string }> } }>;
        }>
      )[0].components[0].props.components
    ).map((c): string => c.id);
    expect(afterToggleIds).toEqual([
      'ctrl-biz',
      'ctrl-key',
      'ctrl-period',
      'header-filter-product-type',
    ]);

    // Edit periodFilter, keyOfficeFilter, and linked filterControl atomically.
    const editedPeriod = editIocHeaderControl(toggled.draft, periodLoc, {
      label: '财报期间',
      precision: 'month',
      periodModes: ['quarter', 'year'],
      defaultMode: 'quarter',
    });
    expect(editedPeriod.ok).toBe(true);
    if (!editedPeriod.ok) {
      return;
    }
    const editedKey = editIocHeaderControl(editedPeriod.draft, keyLoc, {
      label: '重点国代开关',
      defaultBoolean: true,
    });
    expect(editedKey.ok).toBe(true);
    if (!editedKey.ok) {
      return;
    }
    const editedFilter = editIocHeaderControl(editedKey.draft, bizLoc, {
      label: '核心业务线',
    });
    expect(editedFilter.ok).toBe(true);
    if (!editedFilter.ok) {
      return;
    }

    const resolvedPeriod = resolveAuthoringNode(editedFilter.draft.pageDocument, periodLoc);
    expect(resolvedPeriod?.kind).toBe('header-control');
    if (resolvedPeriod?.kind === 'header-control') {
      expect(resolvedPeriod.label).toBe('财报期间');
    }
    const filters = editedFilter.draft.pageDocument.filters as Array<{
      id: string;
      label?: string;
    }>;
    expect(filters.find((f): boolean => f.id === 'biz-line')).toMatchObject({
      label: '核心业务线',
    });

    // Delete control cleanly.
    const removed = deleteChildItem(editedFilter.draft, keyLoc);
    expect(removed.ok).toBe(true);
    if (!removed.ok) {
      return;
    }
    expect(relocateComponentLocator(removed.draft.canvasDocument, keyLoc)).toEqual({
      sectionId: 'sec-header',
      componentId: 'main-header',
    });
  });

  it('enforces compositeCard filterLayout toolbar group boundaries and supports nested editing + DataSourceStudio', (): void => {
    const created = createCanvasAuthoringDraft(buildParentChildFixture());
    expect(created.ok ? '' : created.message).toBe('');
    if (!created.ok) {
      return;
    }
    const cardProps = (
      (
        created.draft.canvasDocument.sections as Array<{
          components: Array<{ props: Record<string, unknown> }>;
        }>
      )[1].components[0].props
    );
    expect(compositeToolbarBoundary(cardProps)).toBe(2);

    const filter1Loc: ComponentLocator = {
      sectionId: 'sec-body',
      componentId: 'comp-card',
      childPath: [{ kind: 'composite-child', id: 'card-filter-1' }],
    };
    const kpiLoc: ComponentLocator = {
      sectionId: 'sec-body',
      componentId: 'comp-card',
      childPath: [{ kind: 'composite-child', id: 'card-kpi' }],
    };

    // Moving filterGroup across boundary into body grid is rejected cleanly.
    expect(moveChildItem(created.draft, filter1Loc, 2)).toMatchObject({ ok: false });
    // Moving metricCard into leading toolbar filter zone is rejected cleanly.
    expect(moveChildItem(created.draft, kpiLoc, 1)).toMatchObject({ ok: false });

    // Moving within toolbar group succeeds.
    const movedToolbar = moveChildItem(created.draft, filter1Loc, 1);
    expect(movedToolbar.ok).toBe(true);
    if (!movedToolbar.ok) {
      return;
    }
    // Moving within body group succeeds.
    const movedBody = moveChildItem(movedToolbar.draft, kpiLoc, 3);
    expect(movedBody.ok).toBe(true);
    if (!movedBody.ok) {
      return;
    }
    const childIds = (
      (
        movedBody.draft.pageDocument.sections as Array<{
          components: Array<{ props: { components: Array<{ id: string }> } }>;
        }>
      )[1].components[0].props.components
    ).map((c): string => c.id);
    expect(childIds).toEqual(['card-filter-2', 'card-filter-1', 'card-note', 'card-kpi']);

    // Edit title, span, scalar prop, and detach shared dataSource on nested composite child.
    const edited = editComponent(movedBody.draft, kpiLoc, { title: '更新后嵌套指标卡', span: 8 });
    expect(edited.ok).toBe(true);
    if (!edited.ok) {
      return;
    }
    const scalar = applySchemaScalarEdit(edited.draft, kpiLoc, 'showTrendArrows', false);
    expect(scalar.ok).toBe(true);
    if (!scalar.ok) {
      return;
    }
    const slots = componentDataSlots(scalar.draft, kpiLoc);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.dataSourceId).toBe('sales-summary');
    expect(slots[0]?.sharedWith.map((c): string => c.componentId)).toContain('tab-kpi');

    const detached = detachDataSourceForComponent(scalar.draft, kpiLoc, 'main');
    expect(detached.result.ok).toBe(true);
    expect(detached.newDataSourceId).toBe('sales-summary-card-kpi');
  });

  it('navigates, reorders, edits, and protects minimum-1 constraints in tabContainer', (): void => {
    const created = createCanvasAuthoringDraft(buildParentChildFixture());
    expect(created.ok ? '' : created.message).toBe('');
    if (!created.ok) {
      return;
    }

    const tab1Loc: ComponentLocator = {
      sectionId: 'sec-body',
      componentId: 'tabs-card',
      childPath: [{ kind: 'tab', tabId: 'tab-1' }],
    };
    const tabKpiLoc: ComponentLocator = {
      sectionId: 'sec-body',
      componentId: 'tabs-card',
      childPath: [{ kind: 'tab-child', tabId: 'tab-1', id: 'tab-kpi' }],
    };
    const tab2TextLoc: ComponentLocator = {
      sectionId: 'sec-body',
      componentId: 'tabs-card',
      childPath: [{ kind: 'tab-child', tabId: 'tab-2', id: 'tab2-text' }],
    };

    expect(locatorOfAnyComponent(created.draft.canvasDocument, 'tab-kpi')).toEqual(tabKpiLoc);
    expect(
      breadcrumbSegments(created.draft.canvasDocument, tabKpiLoc).map((s): string => s.label),
    ).toEqual(['全部组件', '明细标签容器', '概览页签', '页签指标卡']);

    const outlineMap = outlineChildrenMap(created.draft.canvasDocument);
    expect(outlineMap.get('main-header')).toHaveLength(3);
    expect(outlineMap.get('comp-card')).toHaveLength(4);
    expect(outlineMap.get('tabs-card')?.[0]?.children).toHaveLength(2);

    // Grid tabContainer allows child span edit & child reorder.
    const editedChild = editComponent(created.draft, tabKpiLoc, { title: '核心页签指标', span: 4 });
    expect(editedChild.ok).toBe(true);
    if (!editedChild.ok) {
      return;
    }
    const movedTabChild = moveChildItem(editedChild.draft, tabKpiLoc, 1);
    expect(movedTabChild.ok).toBe(true);
    if (!movedTabChild.ok) {
      return;
    }

    // Cannot delete last child in tab-2.
    expect(deleteChildItem(movedTabChild.draft, tab2TextLoc)).toMatchObject({ ok: false });

    // Deleting tab-1 updates defaultTab to tab-2 and cannot delete remaining last tab.
    const deletedTab1 = deleteChildItem(movedTabChild.draft, tab1Loc);
    expect(deletedTab1.ok).toBe(true);
    if (!deletedTab1.ok) {
      return;
    }
    const tabsProps = (
      (
        deletedTab1.draft.pageDocument.sections as Array<{
          components: Array<{ props: { defaultTab?: string; tabs: Array<{ id: string }> } }>;
        }>
      )[1].components[1].props
    );
    expect(tabsProps.defaultTab).toBe('tab-2');
    expect(
      deleteChildItem(deletedTab1.draft, {
        sectionId: 'sec-body',
        componentId: 'tabs-card',
        childPath: [{ kind: 'tab', tabId: 'tab-2' }],
      }),
    ).toMatchObject({ ok: false });

    // Relocating tab-child after parent moves across sections keeps childPath intact.
    const movedParent = moveComponent(
      created.draft,
      { sectionId: 'sec-body', componentId: 'tabs-card' },
      { sectionId: 'sec-header', index: 1 },
    );
    expect(movedParent.ok).toBe(true);
    if (!movedParent.ok) {
      return;
    }
    expect(relocateComponentLocator(movedParent.draft.canvasDocument, tabKpiLoc)).toEqual({
      sectionId: 'sec-header',
      componentId: 'tabs-card',
      childPath: [{ kind: 'tab-child', tabId: 'tab-1', id: 'tab-kpi' }],
    });
  });

  it('supports adding, resolving, and editing builtin iocHeader currencyFilter controls', (): void => {
    const created = createCanvasAuthoringDraft(buildParentChildFixture());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const headerLoc: ComponentLocator = { sectionId: 'sec-header', componentId: 'main-header' };
    const added = editIocHeader(created.draft, headerLoc, {
      builtinControl: { type: 'currencyFilter', enabled: true },
    });
    expect(added.ok).toBe(true);
    if (!added.ok) {
      return;
    }
    const currencyLoc: ComponentLocator = {
      sectionId: 'sec-header',
      componentId: 'main-header',
      childPath: [{ kind: 'header-control', id: 'header-currency-filter' }],
    };
    const resolved = resolveAuthoringNode(added.draft.canvasDocument, currencyLoc);
    expect(resolved?.kind).toBe('header-control');
    if (resolved?.kind === 'header-control') {
      expect(resolved.controlType).toBe('currencyFilter');
      expect(resolved.filterId).toBe('currency');
      expect(resolved.label).toBe('币种');
      expect(resolved.kindLabel).toBe('币种切换');
    }

    const edited = editIocHeaderControl(added.draft, currencyLoc, {
      label: '结算币种',
      defaultCurrency: 'USD',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) {
      return;
    }
    const updated = resolveAuthoringNode(edited.draft.canvasDocument, currencyLoc);
    expect(updated?.kind).toBe('header-control');
    if (updated?.kind === 'header-control') {
      expect(updated.label).toBe('结算币种');
      expect(updated.control?.props).toEqual({ label: '结算币种', default: 'USD' });
    }
  });
});
