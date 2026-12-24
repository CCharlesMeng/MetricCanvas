<svelte:options css="injected" />
<script lang="ts">
  /**
   * 组件分发:页面组件类型 → 纯渲染组件的唯一落点。
   *
   * 穷尽分发表分别由 `widget-host-state.ts`、`plan.ts` 与
   * `registry.ts` 在编译期约束;新增 `Component['type']` 未登记时
   * `pnpm check` 直接失败。本身零状态:数据槽、宿主态与交互回调全部由统一运行时传入。
   */
  import { getContext, type Snippet } from 'svelte';
  import {
    tabChildren,
    type Component,
    type DataSnapshot,
    type Row,
    type TabContainerComponent,
  } from '@metriccanvas/page/internal';
  import { Button } from '@metriccanvas/ui';
  import type { PageDataSnapshots } from '../../../runtime/src';
  import {
    CompositeCard,
    MapChart,
    MetricCard,
    TabContainer,
    type NamedDataSlots,
    type TextBlockLink,
  } from '../../../widgets/src';
  import { CHART_OPTION_PATHS, useRuntimeLocale } from '../../../widgets/src/internal';
  import type { AiSummaryConfig, AiSummarySnapshot } from '../ai-summary';
  import {
    nestedRenderEntry,
    resolveComponentDispatch,
    type ComponentDispatchPlan,
    type ComponentDispatchPlanFor,
    type ComponentDispatchRuntime,
    type RenderEntry,
  } from './plan';
  import type { NestedComponentRender, TableRenderBinding } from './component-render';
  import { resolveComponentRenderer, type ComposedRendererKey } from './registry';
  import { SOURCE_FILTER_CONTEXT, type SourceFilterReader } from '../dashboard/source-filter-context';
  import IocHeader from '../ioc-header/IocHeader.svelte';
  import IocHeaderFrame from '../ioc-header/IocHeaderFrame.svelte';
  import type { IocHeaderRenderBinding } from '../ioc-header/render-binding';
  import MetricDefinitionTrigger from '../metric-definition/MetricDefinitionTrigger.svelte';
  import { METRIC_DEFINITION_TIPS, type MetricDefinitionTips } from '../metric-definition/session';
  import { METRIC_ROW_ACTION_CONTEXT, type MetricRowActionHandler } from './metric-row-action';
  import { PRESENTATION_CONTEXT, type PresentationReader } from '../surface/context-keys';
  import RegionMapViewport from '../region-map/RegionMapViewport.svelte';
  import {
    createRetainedScreenData,
    RETAINED_SCREEN_DATA,
    type RetainedScreenData,
  } from './retained-screen-data';
  import RuntimeSection from '../RuntimeSection.svelte';
  import { TAB_SELECTION_CONTEXT, type TabSelectionContext } from './tab-selection';
  import WidgetHost from './WidgetHost.svelte';

  const metricDefinitionTips = getContext<MetricDefinitionTips | undefined>(METRIC_DEFINITION_TIPS);
  const metricRowAction = getContext<MetricRowActionHandler | undefined>(METRIC_ROW_ACTION_CONTEXT);
  const tabSelection = getContext<TabSelectionContext | undefined>(TAB_SELECTION_CONTEXT);
  const retainedScreenData =
    getContext<RetainedScreenData | undefined>(RETAINED_SCREEN_DATA) ?? createRetainedScreenData();
  const sourceFilters = getContext<SourceFilterReader | undefined>(SOURCE_FILTER_CONTEXT);
  const presentation = getContext<PresentationReader | undefined>(PRESENTATION_CONTEXT);
  const optionPaths = getContext<() => Map<string, string>>(CHART_OPTION_PATHS);
  const readLocale = useRuntimeLocale();

  interface Props {
    component: Component;
    iocHeader?: IocHeaderRenderBinding;
    initialTabs?: ReadonlyMap<string, string>;
    summarySnapshot?: AiSummarySnapshot;
    exportMode?: boolean;
    filterGroupReadOnly?: boolean;
    filterGroupValue?: (component: Component) => string | undefined;
    optionalFilterGroupIds?: ReadonlySet<string>;
    onfiltergroup?: (component: Component, value: string | undefined) => void;
    headerControls?: Snippet<[string[]]>;
    headerPeriod?: (component: Extract<Component, { type: 'reportHeader' }>) => string | undefined;
    /** 已投影的数据槽:表格的 main 槽已按当前视图状态裁剪。 */
    data: NamedDataSlots;
    /** WidgetHost 呈现的宿主态(加载 / 错误 / 空 / 就绪)。 */
    snapshot: DataSnapshot;
    /** 全页数据快照,只有 AI 总结的关联数据需要。 */
    pageSnapshots: PageDataSnapshots;
    aiSummary?: AiSummaryConfig;
    /** text 组件的跨页链接,已由运行时解析为可点击目标。 */
    textLinks?: TextBlockLink[];
    /** 数据项点击回调;组件不具备 actions 能力时缺席。 */
    onchartclick?: (row: Row) => void;
    /** 地图层级返回上一级回调;顶层/全球态或只读态缺席。 */
    onmapback?: () => void;
    /** MetricCard 显式值级链接回调;未声明时缺席。 */
    onmetriclink?: (row: Row, event: MouseEvent) => void;
    metricHref?: (row: Row) => string | undefined;
    /** 项目详情页头的宿主回退接缝。 */
    onback?: () => void;
    table?: TableRenderBinding;
    /** 地图层级下钻后的底图覆盖。 */
    map?: 'china' | 'world';
    nested?: NestedComponentRender;
  }

  const {
    component: rootComponent,
    iocHeader: rootIocHeader,
    initialTabs,
    exportMode = false,
    filterGroupReadOnly = false,
    filterGroupValue,
    optionalFilterGroupIds,
    onfiltergroup,
    headerControls,
    headerPeriod,
    summarySnapshot: rootSummarySnapshot,
    data: rootData,
    snapshot: rootSnapshot,
    pageSnapshots,
    aiSummary,
    textLinks: rootTextLinks = [],
    onchartclick: rootOnchartclick,
    onmapback: rootOnmapback,
    onmetriclink: rootOnmetriclink,
    metricHref: rootMetricHref,
    onback,
    table: rootTable,
    map: rootMap,
    nested,
  }: Props = $props();

  function dispatchRuntime(): ComponentDispatchRuntime {
    return {
      exportMode,
      filterGroupReadOnly,
      filterGroupValue,
      optionalFilterGroupIds,
      onfiltergroup,
      headerControls,
      headerPeriod,
      initialTabs,
      pageSnapshots,
      aiSummary,
      onback,
      emptyIocControls,
      metricDefinitionTips,
      metricRowAction,
      tabSelection,
      retainedScreenData,
      sourceFilters,
      presentation,
      optionPaths,
      locale: readLocale(),
    };
  }
</script>

{#snippet emptyIocControls(_id: string, _readOnly: boolean)}{/snippet}

<!-- 容器内的子组件递归回本组件;数据与交互仍由统一运行时按组件提供。 -->
{#snippet child(nestedComponent: Component)}
  {#if nested}
    {@render renderComponent(nestedRenderEntry(nested, nestedComponent))}
  {/if}
{/snippet}

{#snippet tabContent(
  container: TabContainerComponent,
  tab: TabContainerComponent['props']['tabs'][number]
)}
  {#if container.props.contentLayout === 'grid'}
    <RuntimeSection
      contentOnly
      section={{ id: `${container.id}-${tab.id}`, components: tabChildren(tab) }}
      componentContent={child}
    />
  {:else}
    {#each tabChildren(tab) as tabChild (tabChild.id)}
      {#if tabChild.type === 'text' || tabChild.type === 'filterGroup' || tabChild.type === 'aiSummary' || tabChild.type === 'compositeCard'}
        <div class="tab-direct-child" data-component-id={tabChild.id}>{@render child(tabChild)}</div>
      {:else}
        {@render child(tabChild)}
      {/if}
    {/each}
  {/if}
{/snippet}

{#snippet renderIocHeader(plan: ComponentDispatchPlanFor<'iocHeader'>)}
  <IocHeaderFrame sticky={plan.sticky}>
    <IocHeader {...plan.binding} staticView={plan.staticView} />
  </IocHeaderFrame>
{/snippet}

{#snippet renderButton(plan: ComponentDispatchPlanFor<'button'>)}
  <div data-button-id={plan.buttonId} data-component-id={plan.buttonId}>
    <Button disabled={plan.disabled} onclick={plan.onclick}>{plan.label}</Button>
  </div>
{/snippet}

{#snippet renderMetricCard(plan: ComponentDispatchPlanFor<'metricCard'>)}
  {#snippet metricTitleAccessory(title: string)}
    {#if plan.definition?.trim()}
      {@render metricStaticDefinitionAccessory(title, plan.definition)}
    {:else if plan.tipCode}
      {@render metricDefinitionAccessory(title, plan.tipCode)}
    {/if}
  {/snippet}
  {#snippet metricDefinitionAccessory(title: string, code: string)}
    {#if metricDefinitionTips}
      <MetricDefinitionTrigger {title} {code} tips={metricDefinitionTips} />
    {/if}
  {/snippet}
  {#snippet metricStaticDefinitionAccessory(title: string, text: string)}
    {#if metricDefinitionTips}
      <MetricDefinitionTrigger {title} {text} tips={metricDefinitionTips} />
    {/if}
  {/snippet}
  <MetricCard
    {...plan.props}
    definitionTip={(plan.canShowStaticDefinition && plan.definition?.trim()) || (plan.canShowDefinition && plan.tipCode) ? metricTitleAccessory : undefined}
    rowDefinitionTip={plan.canShowDefinition ? metricDefinitionAccessory : undefined}
    rowStaticDefinitionTip={plan.canShowStaticDefinition && plan.hasRowStaticDefinition ? metricStaticDefinitionAccessory : undefined}
  />
{/snippet}

{#snippet renderMapChart(plan: ComponentDispatchPlanFor<'mapChart'>)}
  <RegionMapViewport enabled={plan.viewportEnabled} basemap={plan.basemap}>
    {#snippet children(viewport, geography, selection)}
      <MapChart {...plan.chartProps} {selection} {viewport} {geography} />
    {/snippet}
  </RegionMapViewport>
{/snippet}

{#snippet renderTabContainer(plan: ComponentDispatchPlanFor<'tabContainer'>)}
  {#if plan.mode === 'export'}
    <div data-export-tabs>
      {#each plan.component.props.tabs as tab (tab.id)}
        <section data-export-tab={tab.id}>
          <h3>{tab.label}</h3>
          {@render tabContent(plan.component, tab)}
        </section>
      {/each}
    </div>
  {:else}
    <TabContainer {...plan.containerProps}>
      {#snippet children(activeId)}
        {@const tab = plan.component.props.tabs.find((candidate): boolean => candidate.id === activeId)}
        {#if tab}
          {@render tabContent(plan.component, tab)}
        {/if}
      {/snippet}
    </TabContainer>
  {/if}
{/snippet}

{#snippet renderCompositeCard(plan: ComponentDispatchPlanFor<'compositeCard'>)}
  <CompositeCard {...plan.cardProps}>
    {#snippet children(index)}
      {@const nestedChild = plan.component.props.components[index]}
      {#if nestedChild}{@render child(nestedChild)}{/if}
    {/snippet}
  </CompositeCard>
{/snippet}

{#snippet renderTarget(plan: ComponentDispatchPlan)}
  {@const target = resolveComponentRenderer(plan)}
  {@const composedRenderers = {
    iocHeader: renderIocHeader,
    button: renderButton,
    metricCard: renderMetricCard,
    mapChart: renderMapChart,
    tabContainer: renderTabContainer,
    compositeCard: renderCompositeCard,
  } satisfies Record<ComposedRendererKey, Snippet<[never]>>}
  {#if target.kind === 'component'}
    {@const Widget = target.component}
    <Widget {...target.props} />
  {:else if target.kind === 'composed'}
    {@const renderComposed = composedRenderers[target.key] as Snippet<[ComponentDispatchPlan]>}
    {@render renderComposed(plan)}
  {/if}
{/snippet}

{#snippet renderComponent(entry: RenderEntry)}
  {@const plan = resolveComponentDispatch(entry, dispatchRuntime())}
  {#if plan.host.mode === 'direct'}
    {@render renderTarget(plan)}
  {:else}
    <WidgetHost
      snapshot={plan.host.snapshot}
      componentId={entry.component.id}
      retained={plan.host.retained}
      notices={plan.host.notices}
    >
      {#snippet ready(_readySnapshot)}
        {@render renderTarget(plan)}
      {/snippet}
    </WidgetHost>
  {/if}
{/snippet}

{@render renderComponent({
  component: rootComponent,
  iocHeader: rootIocHeader,
  data: rootData,
  snapshot: rootSnapshot,
  table: rootTable,
  onchartclick: rootOnchartclick,
  onmapback: rootOnmapback,
  onmetriclink: rootOnmetriclink,
  metricHref: rootMetricHref,
  map: rootMap,
  textLinks: rootTextLinks,
  summarySnapshot: rootSummarySnapshot,
})}

<style>
  [data-export-tabs] > section {
    margin-bottom: 24px;
  }
</style>
