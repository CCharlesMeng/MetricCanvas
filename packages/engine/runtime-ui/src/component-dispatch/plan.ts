/**
 * Pure, compile-time exhaustive component dispatch planner for `ComponentRenderer`.
 *
 * Every variant of `Component['type']` MUST be registered in `COMPONENT_DISPATCH`.
 * Adding a new component variant to `@metriccanvas/page` without handling it here
 * fails `pnpm check` at compile time.
 */
import {
  type Component,
  engineUiMessages,
  isChartComponent,
  isIocRegionMapHierarchyFilter,
  type MetricCardRow,
  type Row,
  selectedTab,
  type TableComponent,
  tabChildren,
} from '@metriccanvas/page/internal';
import { fieldRow } from '../../../widgets/src/internal';
import { exportSummarySnapshot } from '../ai-summary/view/content';
import type { TableRenderBinding } from './component-render';
import {
  type ComponentDispatchRuntime,
  DIRECT_HOST,
  type HostEnvelope,
  type MainDataSlots,
  type RenderEntry,
  type ResolvedRenderState,
  resolveRenderState,
  type TableDataSlots,
  widgetHostEnvelope,
  type WidgetHostEnvelope,
} from './component-render-state';
import { compositeFilterToolbar } from '../dashboard/filter-toolbar';
import { resolvedIocHeader } from '../ioc-header/model';
import type { ComponentOfType } from './widget-host-state';

export type {
  ComponentDispatchRuntime,
  DirectHostEnvelope,
  HostEnvelope,
  RenderEntry,
  ResolvedRenderState,
  TableDataSlots,
  WidgetHostEnvelope,
} from './component-render-state';
export {
  nestedRenderEntry,
  placeholderSlots,
  resolveRenderState,
  resolveVisibleData,
} from './component-render-state';

export interface ChartDiagnosticContext {
  componentId: string;
  componentType: 'barChart' | 'lineChart' | 'pieChart';
  path: string;
}

export interface ComponentDispatchContext<K extends Component['type'] = Component['type']> {
  readonly component: ComponentOfType<K>;
  readonly entry: RenderEntry;
  readonly state: ResolvedRenderState;
  readonly runtime: ComponentDispatchRuntime;
}

function hostFor<K extends Component['type']>(
  ctx: ComponentDispatchContext<K>,
): WidgetHostEnvelope {
  return widgetHostEnvelope(ctx.component, ctx.entry, ctx.state, ctx.runtime);
}

function chartDiagnostic(
  component: ComponentOfType<'barChart' | 'lineChart' | 'pieChart'>,
  runtime: ComponentDispatchRuntime,
): ChartDiagnosticContext {
  return {
    componentId: component.id,
    componentType: component.type,
    path: runtime.optionPaths?.().get(component.id) ?? '/props/echartsOption',
  };
}

function rowClickAdapter(
  onchartclick: RenderEntry['onchartclick'],
): ((context: { row: Row }) => void) | undefined {
  return onchartclick ? ({ row }): void => onchartclick(row) : undefined;
}

function compositeChildMinHeight(item: Component): number {
  const isCompactRing = item.type === 'pieChart' && item.props.variant === 'compactRing';
  return isChartComponent(item) && !isCompactRing ? 320 : 0;
}

type StandardTableBindings = Exclude<
  keyof TableRenderBinding,
  'failureNotice' | 'onretry' | 'expansion' | 'paginationConfig'
>;
type StandardTableProps = {
  [K in StandardTableBindings]: TableRenderBinding[K];
} & {
  data: TableDataSlots;
  props: Omit<TableComponent['props'], 'pagination'> & {
    pagination: TableRenderBinding['paginationConfig'];
  };
  interactive: boolean;
};

function buildStandardTableProps(
  component: TableComponent,
  tableData: TableDataSlots,
  table: TableRenderBinding,
  exportMode: boolean,
): StandardTableProps {
  return {
    data: tableData,
    props: { ...component.props, pagination: table.paginationConfig },
    interactive: !exportMode,
    view: table.view,
    selectedCell: table.selectedCell,
    sortReset: table.sortReset,
    columnCandidates: table.columnCandidates,
    oncandidatepreloadvisible: table.oncandidatepreloadvisible,
    oncandidateopen: table.oncandidateopen,
    oncandidatesearch: table.oncandidatesearch,
    oncandidatemore: table.oncandidatemore,
    oncandidateretry: table.oncandidateretry,
    filterOptions: table.filterOptions,
    filterOptionsStatus: table.filterOptionsStatus,
    pagination: table.pagination,
    searchDraft: table.searchDraft,
    searchOption: table.searchOption,
    onsearchoption: table.onsearchoption,
    exporting: table.exporting,
    exportError: table.exportError,
    onsearchdraft: table.onsearchdraft,
    onsearch: table.onsearch,
    onexport: table.onexport,
    oncancelexport: table.oncancelexport,
    onpage: table.onpage,
    onpagesize: table.onpagesize,
    onsort: table.onsort,
    onheaderfilter: table.onheaderfilter,
    oncellselect: table.oncellselect,
    onlink: table.onlink,
    interactionGate: table.interactionGate,
    toolbarEnabled: table.toolbarEnabled,
    linkHref: table.linkHref,
  };
}

function dispatchGaugeClick(
  component: ComponentOfType<'gauge'>,
  mainData: MainDataSlots,
  onchartclick: RenderEntry['onchartclick'],
): (() => void) | undefined {
  if (!onchartclick) {
    return undefined;
  }
  return (): void => {
    const row =
      component.props.valueField === undefined
        ? mainData.main?.snapshot.rows[0]
        : fieldRow(component.props.valueField, mainData);
    if (row) {
      onchartclick(row);
      return;
    }
    if (!component.data) {
      onchartclick({});
    }
  };
}

function dispatchMetricRowAction(
  componentId: string,
  gate: ResolvedRenderState['gate'],
  runtime: ComponentDispatchRuntime,
): ((action: NonNullable<MetricCardRow['action']>) => void) | undefined {
  if (runtime.exportMode || gate?.enabled === false) {
    return undefined;
  }
  const runMetricRowAction = runtime.metricRowAction;
  if (runMetricRowAction) {
    return (action): void => runMetricRowAction(componentId, action);
  }
  const selectFromMetric = runtime.tabSelection?.selectFromMetric;
  if (!selectFromMetric) {
    return undefined;
  }
  return (action): void => {
    if ('selectTab' in action && action.selectTab) {
      selectFromMetric(componentId, action.selectTab.componentId, action.selectTab.tabId);
    }
  };
}

interface EmptyColumnsPlan extends DirectPlan<'table'> {
  mode: 'emptyColumns';
  props: {
    data: TableDataSlots;
    props: TableComponent['props'];
    interactive: boolean;
    view: { pageIndex: number; sort: never[]; headerFilters: Record<string, never> };
  };
}

interface ExpandableTablePlan extends DirectPlan<'table'> {
  mode: 'expandable';
  props: {
    component: TableComponent;
    data: TableDataSlots;
    binding: TableRenderBinding;
    snapshot: RenderEntry['snapshot'];
  };
}

type TablePlan =
  | EmptyColumnsPlan
  | ExpandableTablePlan
  | { type: 'table'; host: WidgetHostEnvelope; mode: 'none'; props?: never }
  | { type: 'table'; host: WidgetHostEnvelope; mode: 'standard'; props: StandardTableProps };

function dispatchTable(ctx: ComponentDispatchContext<'table'>): TablePlan {
  const { component, entry, state, runtime } = ctx;
  if (component.props.columns.length === 0) {
    return {
      type: 'table' as const,
      host: DIRECT_HOST,
      mode: 'emptyColumns' as const,
      props: {
        data: state.tableData.main
          ? state.tableData
          : {
              main: {
                fields: {},
                snapshot: { status: 'ready' as const, rows: [] },
              },
            },
        props: component.props,
        interactive: false,
        view: { pageIndex: 0, sort: [], headerFilters: {} },
      },
    };
  }
  if (state.table?.expansion != null && !runtime.exportMode) {
    return {
      type: 'table' as const,
      host: DIRECT_HOST,
      mode: 'expandable' as const,
      props: { component, data: state.tableData, binding: state.table, snapshot: entry.snapshot },
    };
  }
  const host = hostFor(ctx);
  if (!state.table) {
    return { type: 'table' as const, host, mode: 'none' as const };
  }
  return {
    type: 'table' as const,
    host,
    mode: 'standard' as const,
    props: buildStandardTableProps(component, state.tableData, state.table, runtime.exportMode),
  };
}

type ExhaustiveDispatchShape = {
  readonly [K in Component['type']]: (ctx: ComponentDispatchContext<K>) => {
    readonly type: K;
    readonly host: HostEnvelope;
  };
};

interface DirectPlan<K extends Component['type']> {
  type: K;
  host: typeof DIRECT_HOST;
}

interface HeaderPlan extends DirectPlan<'iocHeader'> {
  sticky: boolean;
  staticView: boolean;
  binding: NonNullable<RenderEntry['iocHeader']>;
}

type FilterGroupPlan = DirectPlan<'filterGroup'> & {
  props: {
    source: ReturnType<NonNullable<ComponentDispatchRuntime['sourceFilters']>>;
    control: ComponentOfType<'filterGroup'>['props'];
    value?: string;
    label: string;
    emptyLabel?: string;
    required: boolean;
    exportMode: boolean;
    disabled: boolean;
    onchange: (value?: string) => void;
  };
};

type TabContainerPlan = DirectPlan<'tabContainer'> & {
  mode: 'export' | 'interactive';
  component: ComponentOfType<'tabContainer'>;
  containerProps: {
    title?: string;
    variant: ComponentOfType<'tabContainer'>['props']['variant'];
    tabs: Array<{ id: string; label: string; contentCount: number }>;
    initialTab?: string;
    defaultTab?: string;
    activeTab?: string;
    onselect: (id: string) => void;
  };
};

type CompositeCardPlan = DirectPlan<'compositeCard'> & {
  component: ComponentOfType<'compositeCard'>;
  cardProps: {
    toolbar: ReturnType<typeof compositeFilterToolbar>;
    title?: string;
    titleIcon: ComponentOfType<'compositeCard'>['props']['titleIcon'];
    variant: ComponentOfType<'compositeCard'>['props']['variant'];
    spans: number[];
    itemIds: string[];
    minHeights: number[];
    dividers?: boolean;
  };
};

interface ButtonPlan extends DirectPlan<'button'> {
  buttonId: string;
  label: string;
  disabled: boolean;
  onclick: () => void;
}

interface ReportHeaderPlan extends DirectPlan<'reportHeader'> {
  props: {
    props: ComponentOfType<'reportHeader'>['props'];
    period?: string;
    controls: ComponentDispatchRuntime['headerControls'];
    onback: ComponentDispatchRuntime['onback'];
    exportMode: boolean;
  };
}

interface TextPlan extends DirectPlan<'text'> {
  props: { props: ComponentOfType<'text'>['props']; links: RenderEntry['textLinks'] };
}

interface WidgetPlan<K extends Component['type'], Events extends object = Record<never, never>> {
  type: K;
  host: WidgetHostEnvelope;
  props: { data: MainDataSlots; props: ComponentOfType<K>['props'] } & Events;
}

type ChartPlan<
  K extends ChartDiagnosticContext['componentType'],
  Event extends string,
> = WidgetPlan<
  K,
  { diagnostic: ChartDiagnosticContext } & Record<Event, ReturnType<typeof rowClickAdapter>>
>;

interface MetricCardPlan {
  type: 'metricCard';
  host: WidgetHostEnvelope;
  tipCode?: string;
  definition?: string;
  canShowDefinition: boolean;
  canShowStaticDefinition: boolean;
  hasRowStaticDefinition: boolean;
  props: {
    loading: boolean;
    data: ResolvedRenderState['metricData'];
    animate: boolean;
    props: ComponentOfType<'metricCard'>['props'];
    onlink: RenderEntry['onmetriclink'];
    linkHref: RenderEntry['metricHref'];
    onaction: ReturnType<typeof dispatchMetricRowAction>;
  };
}

interface MapChartPlan {
  type: 'mapChart';
  host: WidgetHostEnvelope;
  viewportEnabled: boolean;
  basemap: ComponentOfType<'mapChart'>['props']['map'];
  chartProps: {
    data: MainDataSlots;
    props: ComponentOfType<'mapChart'>['props'];
    map: RenderEntry['map'];
    onback?: NonNullable<RenderEntry['onmapback']>;
    onregionclick: ReturnType<typeof rowClickAdapter>;
  };
}

type AiSummaryPlan = DirectPlan<'aiSummary'> &
  (
    | {
        mode: 'export';
        props: {
          props: ComponentOfType<'aiSummary'>['props'];
          data: ReturnType<typeof exportSummarySnapshot>;
          onretry: () => void;
          componentId?: undefined;
          sourceSnapshots?: undefined;
          config?: undefined;
        };
      }
    | {
        mode: 'live';
        props: {
          componentId: string;
          props: ComponentOfType<'aiSummary'>['props'];
          sourceSnapshots: ComponentDispatchRuntime['pageSnapshots'];
          config: ComponentDispatchRuntime['aiSummary'];
          data?: undefined;
          onretry?: undefined;
        };
      }
  );

export const COMPONENT_DISPATCH = {
  iocHeader: ({
    component,
    entry,
    runtime,
  }: ComponentDispatchContext<'iocHeader'>): HeaderPlan => ({
    type: 'iocHeader' as const,
    host: DIRECT_HOST,
    sticky: !runtime.exportMode,
    staticView: runtime.exportMode,
    binding: entry.iocHeader ?? {
      model: resolvedIocHeader(component.props),
      filterIds: component.props.filterIds ?? [],
      controls: runtime.emptyIocControls,
    },
  }),

  filterGroup: ({
    component,
    state,
    runtime,
  }: ComponentDispatchContext<'filterGroup'>): FilterGroupPlan => {
    const declaration = runtime
      .presentation?.()
      ?.context.declarations.find((filter): boolean => filter.id === component.props.filterId);
    return {
      type: 'filterGroup' as const,
      host: DIRECT_HOST,
      props: {
        source: runtime.sourceFilters?.(component.props.filterId),
        control: component.props,
        value: runtime.filterGroupValue?.(component),
        label: declaration?.label ?? engineUiMessages(runtime.locale).filterLabel,
        emptyLabel: declaration?.type === 'dimension' ? declaration.emptyLabel : undefined,
        required: !(runtime.optionalFilterGroupIds?.has(component.props.filterId) ?? false),
        exportMode: runtime.exportMode,
        disabled: runtime.filterGroupReadOnly || state.gate?.enabled === false,
        onchange: (value?: string): void => runtime.onfiltergroup?.(component, value),
      },
    };
  },

  button: ({
    component,
    entry,
    state,
    runtime,
  }: ComponentDispatchContext<'button'>): ButtonPlan => ({
    type: 'button' as const,
    host: DIRECT_HOST,
    buttonId: component.id,
    label: component.props.label,
    disabled:
      runtime.exportMode ||
      state.gate?.enabled === false ||
      runtime.presentation?.()?.gate(component.props.action).enabled === false,
    onclick: (): void => entry.onchartclick?.({}),
  }),

  reportHeader: ({
    component,
    runtime,
  }: ComponentDispatchContext<'reportHeader'>): ReportHeaderPlan => ({
    type: 'reportHeader' as const,
    host: DIRECT_HOST,
    props: {
      props: component.props,
      period: runtime.headerPeriod?.(component),
      controls: runtime.headerControls,
      onback: runtime.onback,
      exportMode: runtime.exportMode,
    },
  }),

  text: ({ component, entry }: ComponentDispatchContext<'text'>): TextPlan => ({
    type: 'text' as const,
    host: DIRECT_HOST,
    props: { props: component.props, links: entry.textLinks },
  }),

  aiSummary: ({
    component,
    entry,
    runtime,
  }: ComponentDispatchContext<'aiSummary'>): AiSummaryPlan =>
    runtime.exportMode
      ? {
          type: 'aiSummary' as const,
          host: DIRECT_HOST,
          mode: 'export' as const,
          props: {
            props: component.props,
            data: exportSummarySnapshot(component.props, entry.summarySnapshot),
            onretry: (): void => {},
          },
        }
      : {
          type: 'aiSummary' as const,
          host: DIRECT_HOST,
          mode: 'live' as const,
          props: {
            componentId: component.id,
            props: component.props,
            sourceSnapshots: runtime.pageSnapshots,
            config: runtime.aiSummary,
          },
        },

  tabContainer: ({
    component,
    runtime,
  }: ComponentDispatchContext<'tabContainer'>): TabContainerPlan => ({
    type: 'tabContainer' as const,
    host: DIRECT_HOST,
    mode: (runtime.exportMode ? 'export' : 'interactive') as 'export' | 'interactive',
    component,
    containerProps: {
      title: 'title' in component.props ? component.props.title : undefined,
      variant: component.props.variant,
      tabs: component.props.tabs.map(
        (tab): { id: string; label: string; contentCount: number } => ({
          id: tab.id,
          label: tab.label,
          contentCount: tabChildren(tab).length,
        }),
      ),
      initialTab: runtime.initialTabs?.get(component.id),
      defaultTab: component.props.defaultTab,
      activeTab: runtime.tabSelection
        ? selectedTab(component, runtime.tabSelection.selections())
        : undefined,
      onselect: (id: string): void => runtime.tabSelection?.select(component.id, id),
    },
  }),

  compositeCard: ({ component }: ComponentDispatchContext<'compositeCard'>): CompositeCardPlan => ({
    type: 'compositeCard' as const,
    host: DIRECT_HOST,
    component,
    cardProps: {
      toolbar: compositeFilterToolbar(component),
      title: 'title' in component.props ? component.props.title : undefined,
      titleIcon: component.props.titleIcon,
      variant: component.props.variant,
      spans: component.props.components.map((item): number => item.layout.span),
      itemIds: component.props.components.map((item): string => item.id),
      minHeights: component.props.components.map(compositeChildMinHeight),
      dividers: component.props.dividers,
    },
  }),

  metricCard: (ctx: ComponentDispatchContext<'metricCard'>): MetricCardPlan => {
    const { component, entry, state, runtime } = ctx;
    const interactiveTips = !runtime.exportMode && !state.screen.retained;
    const hasRowStaticDefinition = [
      ...(component.props.rows ?? []),
      ...(component.props.secondaryRows ?? []),
    ].some(
      (row): boolean => typeof row.definition === 'string' && row.definition.trim().length > 0,
    );
    return {
      type: 'metricCard' as const,
      host: hostFor(ctx),
      tipCode: component.props.tipCode,
      definition: component.props.definition,
      canShowDefinition: Boolean(interactiveTips && runtime.metricDefinitionTips?.available()),
      canShowStaticDefinition: Boolean(
        interactiveTips && runtime.metricDefinitionTips !== undefined,
      ),
      hasRowStaticDefinition,
      props: {
        loading: entry.snapshot.status === 'loading',
        data: state.metricData,
        animate: !runtime.exportMode,
        props: component.props,
        onlink: entry.onmetriclink,
        linkHref: entry.metricHref,
        onaction: dispatchMetricRowAction(component.id, state.gate, runtime),
      },
    };
  },

  barChart: (ctx: ComponentDispatchContext<'barChart'>): ChartPlan<'barChart', 'onbarclick'> => ({
    type: 'barChart' as const,
    host: hostFor(ctx),
    props: {
      diagnostic: chartDiagnostic(ctx.component, ctx.runtime),
      data: ctx.state.mainData,
      props: ctx.component.props,
      onbarclick: rowClickAdapter(ctx.entry.onchartclick),
    },
  }),

  lineChart: (
    ctx: ComponentDispatchContext<'lineChart'>,
  ): ChartPlan<'lineChart', 'onpointclick'> => ({
    type: 'lineChart' as const,
    host: hostFor(ctx),
    props: {
      diagnostic: chartDiagnostic(ctx.component, ctx.runtime),
      data: ctx.state.mainData,
      props: ctx.component.props,
      onpointclick: rowClickAdapter(ctx.entry.onchartclick),
    },
  }),

  pieChart: (ctx: ComponentDispatchContext<'pieChart'>): ChartPlan<'pieChart', 'onsliceclick'> => ({
    type: 'pieChart' as const,
    host: hostFor(ctx),
    props: {
      diagnostic: chartDiagnostic(ctx.component, ctx.runtime),
      data: ctx.state.mainData,
      props: ctx.component.props,
      onsliceclick: rowClickAdapter(ctx.entry.onchartclick),
    },
  }),

  rankingCard: (
    ctx: ComponentDispatchContext<'rankingCard'>,
  ): WidgetPlan<'rankingCard', { onrowclick: RenderEntry['onchartclick'] }> => ({
    type: 'rankingCard' as const,
    host: hostFor(ctx),
    props: {
      data: ctx.state.mainData,
      props: ctx.component.props,
      onrowclick: ctx.entry.onchartclick,
    },
  }),

  rankingDetailCard: (
    ctx: ComponentDispatchContext<'rankingDetailCard'>,
  ): WidgetPlan<'rankingDetailCard'> => ({
    type: 'rankingDetailCard' as const,
    host: hostFor(ctx),
    props: { data: ctx.state.mainData, props: ctx.component.props },
  }),

  keyValuePanel: (ctx: ComponentDispatchContext<'keyValuePanel'>): WidgetPlan<'keyValuePanel'> => ({
    type: 'keyValuePanel' as const,
    host: hostFor(ctx),
    props: { data: ctx.state.mainData, props: ctx.component.props },
  }),

  categoryBreakdown: (
    ctx: ComponentDispatchContext<'categoryBreakdown'>,
  ): WidgetPlan<'categoryBreakdown'> => ({
    type: 'categoryBreakdown' as const,
    host: hostFor(ctx),
    props: { data: ctx.state.mainData, props: ctx.component.props },
  }),

  fieldText: (ctx: ComponentDispatchContext<'fieldText'>): WidgetPlan<'fieldText'> => ({
    type: 'fieldText' as const,
    host: hostFor(ctx),
    props: { data: ctx.state.mainData, props: ctx.component.props },
  }),

  gauge: (
    ctx: ComponentDispatchContext<'gauge'>,
  ): WidgetPlan<'gauge', { onclick: ReturnType<typeof dispatchGaugeClick> }> => ({
    type: 'gauge' as const,
    host: hostFor(ctx),
    props: {
      data: ctx.state.mainData,
      props: ctx.component.props,
      onclick: dispatchGaugeClick(ctx.component, ctx.state.mainData, ctx.entry.onchartclick),
    },
  }),

  table: dispatchTable,

  mapChart: (ctx: ComponentDispatchContext<'mapChart'>): MapChartPlan => ({
    type: 'mapChart' as const,
    host: hostFor(ctx),
    viewportEnabled: isIocRegionMapHierarchyFilter(ctx.component.props.hierarchyFilter),
    basemap: ctx.entry.map ?? ctx.component.props.map,
    chartProps: {
      data: ctx.state.mainData,
      props: ctx.component.props,
      map: ctx.entry.map,
      onback: ctx.runtime.exportMode ? undefined : ctx.entry.onmapback,
      onregionclick:
        ctx.entry.onchartclick != null && !ctx.state.mainData.main?.progress
          ? ({ row }: { row: Row }): void => ctx.entry.onchartclick?.(row)
          : undefined,
    },
  }),
} satisfies ExhaustiveDispatchShape;

export type ComponentDispatchPlanMap = {
  readonly [K in Component['type']]: ReturnType<(typeof COMPONENT_DISPATCH)[K]>;
};
export type ComponentDispatchPlanFor<K extends Component['type']> = ComponentDispatchPlanMap[K];
export type ComponentDispatchPlan = ComponentDispatchPlanMap[Component['type']];

export function resolveComponentDispatch(
  entry: RenderEntry,
  runtime: ComponentDispatchRuntime,
): ComponentDispatchPlan {
  const state = resolveRenderState(entry, runtime);
  const handler = COMPONENT_DISPATCH[entry.component.type] as (
    ctx: ComponentDispatchContext,
  ) => ComponentDispatchPlan;
  return handler({ component: entry.component, entry, state, runtime });
}
