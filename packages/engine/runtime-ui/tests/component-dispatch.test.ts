import { readFileSync } from 'node:fs';
import type { Component, DataSnapshot, Row, TableComponent } from '@metriccanvas/page/internal';
import { type TransformResult, transformSync } from 'esbuild';
import { compile } from 'svelte/compiler';
import { describe, expect, it, vi } from 'vitest';
import {
  BarChart,
  CategoryBreakdown,
  FieldText,
  Gauge,
  KeyValuePanel,
  LineChart,
  PieChart,
  RankingCard,
  RankingDetailCard,
  Table,
  TextBlock,
} from '../../widgets/src';
import type { TextBlockLink, NamedDataSlots } from '../../widgets/src/internal';
import { AiSummary, AiSummaryView } from '../src/ai-summary';
import {
  COMPONENT_DISPATCH,
  type ComponentDispatchPlan,
  type ComponentDispatchRuntime,
  nestedRenderEntry,
  type RenderEntry,
  resolveComponentDispatch,
} from '../src/component-dispatch/plan';
import {
  componentDataNotices,
  type NestedComponentRender,
  type TableRenderBinding,
} from '../src/component-dispatch/component-render';
import {
  COMPONENT_RENDERER_REGISTRY,
  resolveComponentRenderer,
} from '../src/component-dispatch/registry';
import FilterGroup from '../src/dashboard/FilterGroup.svelte';
import ReportHeaderView from '../src/component-dispatch/ReportHeaderView.svelte';
import { createRetainedScreenData } from '../src/component-dispatch/retained-screen-data';
import ExpandableTable from '../src/table/views/ExpandableTable.svelte';
import { COMPONENT_HOST_POLICIES, type ComponentHostPolicyMap } from '../src/component-dispatch/widget-host-state';
import type { Presentation } from '../../runtime/src/internal';

const READY_SNAPSHOT: DataSnapshot = {
  status: 'ready',
  rows: [{ id: 'r1', label: 'A', value: 42 }],
};

const MAIN_SLOTS: NamedDataSlots = {
  main: {
    fields: {},
    sourceStatus: 'ready',
    snapshot: { status: 'ready', rows: [{ id: 'r1', label: 'A', value: 42 }] },
  },
};

function makeRuntime(overrides: Partial<ComponentDispatchRuntime> = {}): ComponentDispatchRuntime {
  return {
    exportMode: false,
    filterGroupReadOnly: false,
    pageSnapshots: new Map(),
    emptyIocControls: ((): void => {}) as unknown as ComponentDispatchRuntime['emptyIocControls'],
    retainedScreenData: createRetainedScreenData(),
    ...overrides,
  };
}

function makeTableBinding(overrides: Partial<TableRenderBinding> = {}): TableRenderBinding {
  return {
    view: { pageIndex: 0, sort: [], headerFilters: {} },
    filterOptions: {},
    onpage: (): void => {},
    onpagesize: (): void => {},
    onsort: (): void => {},
    onheaderfilter: (): void => {},
    oncellselect: (): void => {},
    ...overrides,
  };
}

function makeEntry(component: Component, overrides: Partial<RenderEntry> = {}): RenderEntry {
  return {
    component,
    data: MAIN_SLOTS,
    snapshot: READY_SNAPSHOT,
    textLinks: [],
    ...overrides,
  };
}

const SAMPLE_COMPONENTS = {
  iocHeader: {
    id: 'c-ioc-header',
    type: 'iocHeader',
    layout: { span: 12 },
    props: { identity: { title: 'IOC 总览' }, filterIds: ['region'] },
  },
  filterGroup: {
    id: 'c-filter-group',
    type: 'filterGroup',
    layout: { span: 4 },
    props: { filterId: 'region', display: 'segmented' },
  },
  button: {
    id: 'c-button',
    type: 'button',
    layout: { span: 2 },
    props: { label: '导出', action: { type: 'navigate', target: '/detail' } },
  },
  reportHeader: {
    id: 'c-report-header',
    type: 'reportHeader',
    layout: { span: 12 },
    props: { title: '经营月报' },
  },
  text: {
    id: 'c-text',
    type: 'text',
    layout: { span: 6 },
    props: { content: '说明文字' },
  },
  aiSummary: {
    id: 'c-ai-summary',
    type: 'aiSummary',
    layout: { span: 12 },
    props: { title: '智能总结', body: '纯文本摘要' },
  },
  tabContainer: {
    id: 'c-tabs',
    type: 'tabContainer',
    layout: { span: 12 },
    props: {
      title: '标签页',
      defaultTab: 't1',
      tabs: [
        {
          id: 't1',
          label: '概览',
          components: [
            {
              id: 'tab-child-text',
              type: 'text',
              layout: { span: 12 },
              props: { content: '子文本' },
            },
          ],
        },
      ],
    },
  },
  compositeCard: {
    id: 'c-composite',
    type: 'compositeCard',
    layout: { span: 12 },
    props: {
      title: '组合卡',
      filterLayout: 'toolbar',
      components: [
        {
          id: 'cc-filter',
          type: 'filterGroup',
          layout: { span: 4 },
          props: { filterId: 'region', align: 'right' },
        },
        {
          id: 'cc-bar',
          type: 'barChart',
          layout: { span: 6 },
          data: { main: 'ds' },
          props: { categoryField: 'label', series: [{ field: 'value' }] },
        },
        {
          id: 'cc-ring',
          type: 'pieChart',
          layout: { span: 6 },
          data: { main: 'ds' },
          props: { variant: 'compactRing', categoryField: 'label', valueField: 'value' },
        },
      ],
    },
  },
  metricCard: {
    id: 'c-metric',
    type: 'metricCard',
    layout: { span: 3 },
    data: { main: 'ds' },
    props: { title: '营收', valueField: 'value', tipCode: 'M_REV' },
  },
  barChart: {
    id: 'c-bar',
    type: 'barChart',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { categoryField: 'label', series: [{ field: 'value' }] },
  },
  lineChart: {
    id: 'c-line',
    type: 'lineChart',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { categoryField: 'label', series: [{ field: 'value' }] },
  },
  pieChart: {
    id: 'c-pie',
    type: 'pieChart',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { categoryField: 'label', valueField: 'value' },
  },
  rankingCard: {
    id: 'c-ranking',
    type: 'rankingCard',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { labelField: 'label', valueField: 'value' },
  },
  rankingDetailCard: {
    id: 'c-ranking-detail',
    type: 'rankingDetailCard',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { labelField: 'label', valueField: 'value' },
  },
  keyValuePanel: {
    id: 'c-kv',
    type: 'keyValuePanel',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { items: [{ label: '值', field: 'value' }] },
  },
  categoryBreakdown: {
    id: 'c-breakdown',
    type: 'categoryBreakdown',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { categoryField: 'label', valueField: 'value' },
  },
  fieldText: {
    id: 'c-field-text',
    type: 'fieldText',
    layout: { span: 6 },
    data: { main: 'ds' },
    props: { field: 'label' },
  },
  gauge: {
    id: 'c-gauge',
    type: 'gauge',
    layout: { span: 4 },
    data: { main: 'ds' },
    props: { valueField: 'value' },
  },
  table: {
    id: 'c-table',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'ds' },
    props: { columns: [{ field: 'label', label: '名称' }] },
  },
  mapChart: {
    id: 'c-map',
    type: 'mapChart',
    layout: { span: 12 },
    data: { main: 'ds' },
    props: { map: 'china', regionField: 'label', valueField: 'value' },
  },
} as unknown as Record<Component['type'], Component>;

const EXPECTED_HOST_MODES = {
  iocHeader: 'direct',
  filterGroup: 'direct',
  button: 'direct',
  reportHeader: 'direct',
  text: 'direct',
  aiSummary: 'direct',
  tabContainer: 'direct',
  compositeCard: 'direct',
  metricCard: 'widgetHost',
  barChart: 'widgetHost',
  lineChart: 'widgetHost',
  pieChart: 'widgetHost',
  rankingCard: 'widgetHost',
  rankingDetailCard: 'widgetHost',
  keyValuePanel: 'widgetHost',
  categoryBreakdown: 'widgetHost',
  fieldText: 'widgetHost',
  gauge: 'widgetHost',
  table: 'widgetHost',
  mapChart: 'widgetHost',
} satisfies Record<Component['type'], 'direct' | 'widgetHost'>;

const EXPECTED_RENDERER_KIND = {
  iocHeader: 'composed',
  filterGroup: 'component',
  button: 'composed',
  reportHeader: 'component',
  text: 'component',
  aiSummary: 'component',
  tabContainer: 'composed',
  compositeCard: 'composed',
  metricCard: 'composed',
  barChart: 'component',
  lineChart: 'component',
  pieChart: 'component',
  rankingCard: 'component',
  rankingDetailCard: 'component',
  keyValuePanel: 'component',
  categoryBreakdown: 'component',
  fieldText: 'component',
  gauge: 'component',
  table: 'component',
  mapChart: 'composed',
} satisfies Record<Component['type'], 'component' | 'composed'>;

const LIVE_RENDERERS: Partial<Record<Component['type'], unknown>> = {
  filterGroup: FilterGroup,
  reportHeader: ReportHeaderView,
  text: TextBlock,
  aiSummary: AiSummary,
  barChart: BarChart,
  lineChart: LineChart,
  pieChart: PieChart,
  rankingCard: RankingCard,
  rankingDetailCard: RankingDetailCard,
  keyValuePanel: KeyValuePanel,
  categoryBreakdown: CategoryBreakdown,
  fieldText: FieldText,
  gauge: Gauge,
  table: Table,
};

describe('compile-time exhaustive dispatch registries', (): void => {
  it('covers every Component["type"] across host policies and dispatch map', (): void => {
    const allTypes = Object.keys(EXPECTED_HOST_MODES) as Component['type'][];
    const hostPolicies: ComponentHostPolicyMap = COMPONENT_HOST_POLICIES;
    const dispatchKeys = Object.keys(COMPONENT_DISPATCH);
    const policyKeys = Object.keys(hostPolicies);
    const dispatchGuard: Record<keyof typeof COMPONENT_DISPATCH, 'direct' | 'widgetHost'> =
      EXPECTED_HOST_MODES;
    const rendererKindGuard: Record<Component['type'], 'component' | 'composed'> =
      EXPECTED_RENDERER_KIND;

    expect(dispatchKeys.sort()).toEqual([...allTypes].sort());
    expect(policyKeys.sort()).toEqual([...allTypes].sort());
    expect(Object.keys(dispatchGuard).sort()).toEqual([...allTypes].sort());
    expect(Object.keys(rendererKindGuard).sort()).toEqual([...allTypes].sort());
    expect(Object.keys(COMPONENT_RENDERER_REGISTRY).sort()).toEqual([...allTypes].sort());
  });

  it('dispatches every Component["type"] with matching plan type and host mode', (): void => {
    const runtime = makeRuntime();
    for (const type of Object.keys(EXPECTED_HOST_MODES) as Component['type'][]) {
      const component = SAMPLE_COMPONENTS[type];
      const entry = makeEntry(component, type === 'table' ? { table: makeTableBinding() } : {});
      const plan: ComponentDispatchPlan = resolveComponentDispatch(entry, runtime);
      expect(plan.type).toBe(type);
      expect(plan.host.mode).toBe(EXPECTED_HOST_MODES[type]);
      const target = resolveComponentRenderer(plan);
      expect(target.kind, type).toBe(EXPECTED_RENDERER_KIND[type]);
      if (target.kind === 'composed') {
        expect(target.key).toBe(type);
      }
      if (target.kind === 'component') {
        expect(target.component).toBeTypeOf('function');
        expect(target.component).toBe(LIVE_RENDERERS[type]);
        expect(target.props).toBe('props' in plan ? plan.props : undefined);
      }
    }
  });
});

describe('dispatch parity per component family', (): void => {
  it('handles iocHeader fallback binding and exportMode flags', (): void => {
    const live = resolveComponentDispatch(makeEntry(SAMPLE_COMPONENTS.iocHeader), makeRuntime());
    expect(live.type).toBe('iocHeader');
    if (live.type !== 'iocHeader') {
      return;
    }
    expect(live.sticky).toBe(true);
    expect(live.staticView).toBe(false);
    expect(live.binding.filterIds).toEqual(['region']);
    expect(live.binding.model.title).toBe('IOC 总览');

    const exported = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.iocHeader),
      makeRuntime({ exportMode: true }),
    );
    if (exported.type !== 'iocHeader') {
      return;
    }
    expect(exported.sticky).toBe(false);
    expect(exported.staticView).toBe(true);
  });

  it('handles filterGroup label fallback, disabled gate, and button action gate', (): void => {
    const onfiltergroup = vi.fn();
    const onclick = vi.fn();
    const presentation = (): Presentation | null =>
      ({
        context: {
          declarations: [{ id: 'region', type: 'dimension', label: '区域', emptyLabel: '请选择区域' }],
        },
        component: (): { enabled: boolean } => ({ enabled: false }),
        gate: (): { enabled: boolean } => ({ enabled: false }),
      }) as unknown as ReturnType<NonNullable<ComponentDispatchRuntime['presentation']>>;

    const fg = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.filterGroup),
      makeRuntime({
        presentation,
        onfiltergroup,
        optionalFilterGroupIds: new Set(['region']),
      }),
    );
    expect(fg.type).toBe('filterGroup');
    if (fg.type !== 'filterGroup') {
      return;
    }
    expect(fg.props.label).toBe('区域');
    expect(fg.props.emptyLabel).toBe('请选择区域');
    expect(fg.props.required).toBe(false);
    expect(fg.props.disabled).toBe(true);
    fg.props.onchange('east');
    expect(onfiltergroup).toHaveBeenCalledWith(SAMPLE_COMPONENTS.filterGroup, 'east');
    fg.props.onchange(undefined);
    expect(onfiltergroup).toHaveBeenCalledWith(SAMPLE_COMPONENTS.filterGroup, undefined);

    const btn = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.button, { onchartclick: onclick }),
      makeRuntime({ presentation }),
    );
    expect(btn.type).toBe('button');
    if (btn.type !== 'button') {
      return;
    }
    expect(btn.disabled).toBe(true);
    btn.onclick();
    expect(onclick).toHaveBeenCalledWith({});
  });

  it('switches aiSummary and tabContainer between live and export modes', (): void => {
    const liveAi = resolveComponentDispatch(makeEntry(SAMPLE_COMPONENTS.aiSummary), makeRuntime());
    expect(liveAi.type === 'aiSummary' && liveAi.mode).toBe('live');

    const exportAi = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.aiSummary),
      makeRuntime({ exportMode: true }),
    );
    expect(exportAi.type).toBe('aiSummary');
    expect(resolveComponentRenderer(exportAi)).toMatchObject({ component: AiSummaryView });
    if (exportAi.type === 'aiSummary' && exportAi.mode === 'export') {
      expect(exportAi.props.data).toEqual({ status: 'ready', text: '纯文本摘要', format: 'text' });
    }

    const select = vi.fn();
    const liveTabs = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.tabContainer),
      makeRuntime({
        tabSelection: { selections: (): Record<string, never> => ({}), select, selectFromMetric: vi.fn() },
      }),
    );
    expect(liveTabs.type).toBe('tabContainer');
    if (liveTabs.type !== 'tabContainer') {
      return;
    }
    expect(liveTabs.mode).toBe('interactive');
    expect(liveTabs.containerProps.tabs).toEqual([{ id: 't1', label: '概览', contentCount: 1 }]);
    liveTabs.containerProps.onselect('t1');
    expect(select).toHaveBeenCalledWith('c-tabs', 't1');

    const exportTabs = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.tabContainer),
      makeRuntime({ exportMode: true }),
    );
    expect(exportTabs.type === 'tabContainer' && exportTabs.mode).toBe('export');
  });

  it('computes compositeCard toolbar, spans, minHeights, and recursive child entries', (): void => {
    const plan = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.compositeCard),
      makeRuntime(),
    );
    expect(plan.type).toBe('compositeCard');
    if (plan.type !== 'compositeCard') {
      return;
    }
    expect(plan.cardProps.toolbar).toEqual({ left: [], right: [0], count: 1 });
    expect(plan.cardProps.spans).toEqual([4, 6, 6]);
    expect(plan.cardProps.minHeights).toEqual([0, 320, 0]);

    const nested: NestedComponentRender = {
      data: (): NamedDataSlots => MAIN_SLOTS,
      snapshot: (): typeof READY_SNAPSHOT => READY_SNAPSHOT,
      table: (): undefined => undefined,
      onchartclick: (): undefined => undefined,
      onmetriclink: (): undefined => undefined,
      metricHref: (): (() => undefined) => (): undefined => undefined,
      map: (): 'world' => 'world',
      textLinks: (): TextBlockLink[] => [{ label: '详情', href: '/d' }] as unknown as RenderEntry['textLinks'],
    };
    const childComponent = plan.component.props.components[1];
    const childEntry = nestedRenderEntry(nested, childComponent);
    const childPlan = resolveComponentDispatch(childEntry, makeRuntime());
    expect(childEntry.map).toBe('world');
    expect(childPlan.type).toBe('barChart');
    expect(childPlan.host.mode).toBe('widgetHost');
  });

  it('preserves metricCard loading slots and wires definition tips & metric tab action', (): void => {
    const selectFromMetric = vi.fn();
    const loadingSlots: NamedDataSlots = {
      main: {
        fields: {},
        sourceStatus: 'loading',
        snapshot: { status: 'ready', rows: [{ value: 99 }] },
      },
    };
    const plan = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.metricCard, {
        data: loadingSlots,
        snapshot: { status: 'loading' },
      }),
      makeRuntime({
        metricDefinitionTips: {
          available: (): boolean => true,
          expanded: (): boolean => false,
          open: vi.fn(),
          close: vi.fn(),
          state: (): undefined => undefined,
        } as unknown as ComponentDispatchRuntime['metricDefinitionTips'],
        tabSelection: { selections: (): Record<string, never> => ({}), select: vi.fn(), selectFromMetric },
      }),
    );
    expect(plan.type).toBe('metricCard');
    if (plan.type !== 'metricCard') {
      return;
    }
    expect(plan.props.loading).toBe(true);
    expect(plan.props.data.main.snapshot.rows).toEqual([{ value: 99 }]);
    expect(plan.canShowDefinition).toBe(true);
    expect(plan.canShowStaticDefinition).toBe(true);
    expect(plan.hasRowStaticDefinition).toBe(false);
    expect(plan.tipCode).toBe('M_REV');
    plan.props.onaction?.({ on: 'click', selectTab: { componentId: 'c-tabs', tabId: 't1' } });
    expect(selectFromMetric).toHaveBeenCalledWith('c-metric', 'c-tabs', 't1');

    const staticCard: Component = {
      id: 'c-metric-static',
      type: 'metricCard',
      layout: { span: 4 },
      data: { main: 'ds-main' },
      props: {
        rows: [{ label: '营收', valueField: 'value', definition: '静态口径说明' }],
      },
    };
    const staticPlan = resolveComponentDispatch(
      makeEntry(staticCard),
      makeRuntime({
        metricDefinitionTips: {
          available: (): boolean => false,
          expanded: (): boolean => false,
          open: vi.fn(),
          leave: vi.fn(),
          remove: vi.fn(),
          panelId: 'tip-panel',
        },
      }),
    );
    expect(staticPlan.type).toBe('metricCard');
    if (staticPlan.type === 'metricCard') {
      expect(staticPlan.canShowDefinition).toBe(false);
      expect(staticPlan.canShowStaticDefinition).toBe(true);
      expect(staticPlan.hasRowStaticDefinition).toBe(true);
    }
  });

  it('wires metricCard filterTable and combined actions via metricRowAction and disables in export or gated states', (): void => {
    const metricRowAction = vi.fn();
    const livePlan = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.metricCard),
      makeRuntime({ metricRowAction }),
    );
    expect(livePlan.type).toBe('metricCard');
    if (livePlan.type !== 'metricCard') {
      return;
    }
    const filterOnly = {
      on: 'click' as const,
      filterTable: { componentId: 'c-table', field: 'bizType', values: ['商务'] },
    };
    const combined = {
      on: 'click' as const,
      selectTab: { componentId: 'c-tabs', tabId: 't1' },
      filterTable: { componentId: 'c-table', field: 'bizType', values: ['商务'] },
      scrollTo: 'c-table',
    };
    const scrollOnly = {
      on: 'click' as const,
      scrollTo: 'detail-section',
    };
    livePlan.props.onaction?.(filterOnly);
    livePlan.props.onaction?.(combined);
    livePlan.props.onaction?.(scrollOnly);
    expect(metricRowAction).toHaveBeenNthCalledWith(1, 'c-metric', filterOnly);
    expect(metricRowAction).toHaveBeenNthCalledWith(2, 'c-metric', combined);
    expect(metricRowAction).toHaveBeenNthCalledWith(3, 'c-metric', scrollOnly);

    const exportPlan = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.metricCard),
      makeRuntime({ exportMode: true, metricRowAction }),
    );
    expect(exportPlan.type === 'metricCard' && exportPlan.props.onaction).toBeUndefined();

    const disabledPresentation = (): Presentation | null =>
      ({
        context: { declarations: [] },
        component: (): { eligible: boolean; enabled: boolean } => ({
          eligible: true,
          enabled: false,
        }),
        gate: (): { eligible: boolean; enabled: boolean } => ({ eligible: true, enabled: false }),
      }) as unknown as ReturnType<NonNullable<ComponentDispatchRuntime['presentation']>>;
    const disabledPlan = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.metricCard),
      makeRuntime({ presentation: disabledPresentation, metricRowAction }),
    );
    expect(disabledPlan.type === 'metricCard' && disabledPlan.props.onaction).toBeUndefined();
  });

  it('adapts chart diagnostics, row click handlers, gauge click, and mapChart progress guard', (): void => {
    const clicked: Row[] = [];
    const onchartclick = (row: Row): number => clicked.push(row);
    const optionPaths = (): Map<string, string> => new Map([['c-bar', '/sections/0/components/0/props/echartsOption']]);

    const bar = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.barChart, { onchartclick }),
      makeRuntime({ optionPaths }),
    );
    if (bar.type !== 'barChart') {
      return;
    }
    expect(bar.props.diagnostic.path).toBe('/sections/0/components/0/props/echartsOption');
    bar.props.onbarclick?.({ row: { id: 'b1' } });

    const line = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.lineChart, { onchartclick }),
      makeRuntime(),
    );
    if (line.type !== 'lineChart') {
      return;
    }
    expect(line.props.diagnostic.path).toBe('/props/echartsOption');
    line.props.onpointclick?.({ row: { id: 'l1' } });

    const pie = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.pieChart, { onchartclick }),
      makeRuntime(),
    );
    if (pie.type !== 'pieChart') {
      return;
    }
    pie.props.onsliceclick?.({ row: { id: 'p1' } });

    const gauge = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.gauge, { onchartclick }),
      makeRuntime(),
    );
    if (gauge.type !== 'gauge') {
      return;
    }
    gauge.props.onclick?.();

    expect(clicked).toEqual([
      { id: 'b1' },
      { id: 'l1' },
      { id: 'p1' },
      { id: 'r1', label: 'A', value: 42 },
    ]);

    const progressingSlots: NamedDataSlots = {
      main: {
        fields: {},
        sourceStatus: 'loading',
        progress: { pendingFields: ['value'] },
        snapshot: { status: 'ready', rows: [{ label: '北京', value: 1 }] },
      },
    };
    const onmapback = vi.fn();
    const mapInProgress = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.mapChart, {
        data: progressingSlots,
        onchartclick,
        onmapback,
        map: 'world',
      }),
      makeRuntime(),
    );
    expect(mapInProgress.type).toBe('mapChart');
    if (mapInProgress.type !== 'mapChart') {
      return;
    }
    expect(mapInProgress.basemap).toBe('world');
    expect(mapInProgress.chartProps.onregionclick).toBeUndefined();
    expect(mapInProgress.chartProps.onback).toBe(onmapback);

    const mapExport = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.mapChart, { onmapback }),
      makeRuntime({ exportMode: true }),
    );
    expect(mapExport.type).toBe('mapChart');
    if (mapExport.type === 'mapChart') {
      expect(mapExport.chartProps.onback).toBeUndefined();
    }
  });

  it('handles all four table dispatch modes and suppresses table host notices on error', (): void => {
    const emptyColsTable = {
      ...SAMPLE_COMPONENTS.table,
      props: { columns: [] },
    } as unknown as TableComponent;
    const emptyPlan = resolveComponentDispatch(makeEntry(emptyColsTable), makeRuntime());
    expect(emptyPlan.type === 'table' && emptyPlan.mode).toBe('emptyColumns');
    expect(resolveComponentRenderer(emptyPlan)).toMatchObject({ component: Table });
    expect(emptyPlan.host.mode).toBe('direct');

    const expandableBinding = makeTableBinding({
      expansion: {} as TableRenderBinding['expansion'],
    });
    const expLive = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.table, { table: expandableBinding }),
      makeRuntime(),
    );
    expect(expLive.type === 'table' && expLive.mode).toBe('expandable');
    expect(resolveComponentRenderer(expLive)).toMatchObject({ component: ExpandableTable });
    expect(expLive.host.mode).toBe('direct');

    const expExport = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.table, { table: expandableBinding }),
      makeRuntime({ exportMode: true }),
    );
    expect(expExport.type === 'table' && expExport.mode).toBe('standard');
    expect(resolveComponentRenderer(expExport)).toMatchObject({ component: Table });
    expect(expExport.host.mode).toBe('widgetHost');

    const noBinding = resolveComponentDispatch(makeEntry(SAMPLE_COMPONENTS.table), makeRuntime());
    expect(noBinding.type === 'table' && noBinding.mode).toBe('none');
    expect(resolveComponentRenderer(noBinding)).toEqual({ kind: 'none' });

    const errorTable = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.table, {
        table: makeTableBinding({ failureNotice: 'union failed' }),
        snapshot: { status: 'error', error: { code: 'DQE_TIMEOUT', message: 'timeout' } },
      }),
      makeRuntime(),
    );
    expect(errorTable.host.mode).toBe('widgetHost');
    if (errorTable.host.mode === 'widgetHost') {
      expect(errorTable.host.notices).toEqual([]);
    }

    expect(
      componentDataNotices(
        SAMPLE_COMPONENTS.table,
        { status: 'error', error: { code: 'DQE_CANCELLED', message: 'DQE 请求已被取消' } },
        new Map(),
        makeTableBinding({ failureNotice: 'union failed' }),
      ),
    ).toEqual([]);
    expect(
      componentDataNotices(
        SAMPLE_COMPONENTS.table,
        { status: 'error', error: { code: 'DQE_TIMEOUT', message: 'timeout' } },
        new Map(),
        makeTableBinding({ failureNotice: 'union failed' }),
      ),
    ).toEqual(['union failed']);
  });

  it('retains non-slot-preserving widget data on reload while letting metricCard bypass retained cache', (): void => {
    const retainedScreenData = createRetainedScreenData();
    const loadingRuntime = makeRuntime({ retainedScreenData });
    retainedScreenData.select({ id: 'bar-page' } as never, undefined, 'rev-1');
    resolveComponentDispatch(makeEntry(SAMPLE_COMPONENTS.barChart), loadingRuntime);
    retainedScreenData.select({ id: 'page-2' } as never, undefined, 'rev-2');
    retainedScreenData.select({ id: 'bar-page' } as never, undefined, 'rev-1');

    const barLoading = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.barChart, {
        data: {
          main: { fields: {}, sourceStatus: 'loading', snapshot: { status: 'ready', rows: [] } },
        },
        snapshot: { status: 'loading' },
      }),
      loadingRuntime,
    );
    expect(barLoading.host.mode).toBe('widgetHost');
    if (barLoading.host.mode === 'widgetHost') {
      expect(barLoading.host.retained).toBe(true);
    }

    const cardLoading = resolveComponentDispatch(
      makeEntry(SAMPLE_COMPONENTS.metricCard, {
        data: {
          main: { fields: {}, sourceStatus: 'loading', snapshot: { status: 'ready', rows: [] } },
        },
        snapshot: { status: 'loading' },
      }),
      loadingRuntime,
    );
    expect(cardLoading.host.mode).toBe('widgetHost');
    if (cardLoading.host.mode === 'widgetHost') {
      expect(cardLoading.host.retained).toBe(false);
    }
  });
});

describe('ComponentRenderer.svelte structural & compilation invariants', (): void => {
  it('compiles cleanly for client & server, preserves css="injected", and has zero component.type chains', (): void => {
    const filename = new URL('../src/component-dispatch/ComponentRenderer.svelte', import.meta.url);
    const source = readFileSync(filename, 'utf8');
    expect(source).toContain('<svelte:options css="injected" />');
    expect(source).not.toMatch(/component\.type\s*===/);

    for (const generate of ['client', 'server'] as const) {
      const result = compile(source, { filename: filename.pathname, generate });
      expect(
        (): TransformResult<{ loader: 'js'; format: 'esm' }> =>
          transformSync(result.js.code, { loader: 'js', format: 'esm' }),
      ).not.toThrow();
    }
  });

  it('memoizes getter-backed plan props in IocHeaderFrame and RegionMapViewport before reading inside $effect', (): void => {
    const headerFrame = readFileSync(
      new URL('../src/ioc-header/IocHeaderFrame.svelte', import.meta.url),
      'utf8',
    );
    expect(headerFrame).toContain('<svelte:options css="injected" />');
    expect(headerFrame).toMatch(/stickyEnabled\s*=\s*\$derived\(sticky\)/);
    expect(headerFrame).not.toContain('if (!sticky');

    const viewport = readFileSync(
      new URL('../src/region-map/RegionMapViewport.svelte', import.meta.url),
      'utf8',
    );
    expect(viewport).toContain('const active = $derived(enabled)');
    expect(viewport).toContain('const activeBasemap = $derived(basemap)');
    const effects = viewport.slice(viewport.indexOf('$effect('));
    expect(effects).not.toMatch(/\bbasemap\b(?=\s*[,}])/);
    expect(effects).not.toMatch(/\benabled\b/);
  });
});
