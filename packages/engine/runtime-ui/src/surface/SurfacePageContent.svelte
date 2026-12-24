<svelte:options css="injected" />
<script lang="ts">
  import { setContext } from 'svelte';
  import type { Page } from '@metriccanvas/page';
  import {
    type Component,
    type FilterDeclaration,
    formatUiMessage,
    optionalFilterGroupIds,
    resolvePageCompatibility,
  } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import ComponentRenderer from '../component-dispatch/ComponentRenderer.svelte';
  import type { RuntimeSurfaceProps } from '../composition-types';
  import FilterBar from '../filters/FilterBar.svelte';
  import { hasVisibleFilters } from '../filters/filter-bar';
  import { resolvePageHeader } from '../ioc-header/page-header';
  import { compatibilityHeaderSection, leadingHeaderSectionId } from '../ioc-header/render-plan';
  import { PENDING_SECTION_SLOTS, type PendingSectionSlotsReader } from './context-keys';
  import { headerPeriod } from '../report-date-header';
  import RuntimeSection from '../RuntimeSection.svelte';
  import { selectedSectionGroup } from '../section-navigation';
  import { hostRenderSnapshot } from '../component-dispatch/widget-host-state';
  import type { SurfaceComponentBindings } from './component-bindings';
  import type { IocNavigationController } from './ioc-navigation-controller';
  import type { PageLifecycleController } from './page-lifecycle';
  import type {
    PageCapabilities,
    PresentationResult,
    SurfaceLifecycleSnapshot,
    TimeContextSnapshot,
  } from './types';
  import type { UrlParamSyncController } from './url-param-sync';

  const {
    readyPage,
    capabilities,
    lifecycleState,
    presentation,
    timeContext,
    sectionsContent,
    aiSummary,
    navigation,
    filterEditing,
    lifecycle,
    bindings,
    iocNav,
    urlSync,
    onLocateSection,
  }: {
    readyPage: Page;
    capabilities: PageCapabilities;
    lifecycleState: SurfaceLifecycleSnapshot;
    presentation: PresentationResult | null;
    timeContext: TimeContextSnapshot;
    sectionsContent: RuntimeSurfaceProps['sectionsContent'];
    aiSummary: RuntimeSurfaceProps['aiSummary'];
    navigation: RuntimeSurfaceProps['navigation'];
    filterEditing: RuntimeSurfaceProps['filterEditing'];
    lifecycle: PageLifecycleController;
    bindings: SurfaceComponentBindings;
    iocNav: IocNavigationController;
    urlSync: UrlParamSyncController;
    onLocateSection: (page: Page, sectionId: string) => void;
  } = $props();

  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  setContext<PendingSectionSlotsReader>(PENDING_SECTION_SLOTS, (sectionId): ReturnType<PendingSectionSlotsReader> =>
    presentation?.pendingSlots.get(sectionId),
  );
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
  const compat = $derived(resolvePageCompatibility(readyPage));
  const header = $derived(
    resolvePageHeader(
      readyPage,
      presentation?.filters ?? readyPage.filters ?? lifecycleState.declarations,
    ),
  );
  const pageReadOnly = $derived(filterEditing?.readOnly || header.readOnly);
  const layoutForm = $derived(compat.layout);
  const firstComponent = $derived(readyPage.sections[0]?.components[0]);
  const leadingDateToolbar = $derived(
    layoutForm === 'report' &&
      !readyPage.sections[0]?.title &&
      firstComponent?.type === 'reportHeader' &&
      firstComponent.layout.span === 12 &&
      (!!firstComponent.props.filterIds?.length ||
        !!firstComponent.props.exportButtons?.length ||
        !!firstComponent.props.pdfExport ||
        !!firstComponent.props.pngExport),
  );
  const toolbarMode = $derived(compat.dashboardHeader.toolbarMode);
  const compatibleHeader = $derived(compatibilityHeaderSection(readyPage));
  const leadingId = $derived(leadingHeaderSectionId(readyPage));
  const projectedSections = $derived(presentation?.sections ?? readyPage.sections);
  const activeSections = $derived(
    lifecycle.activePageSections(
      readyPage,
      projectedSections,
      presentation,
      lifecycleState.selectedGroup,
    ),
  );
  const headerNote = $derived.by((): string | undefined => {
    if (lifecycleState.blockedFilters.length) {
      const labels = lifecycleState.blockedFilters
        .map(
          (id): string =>
            (readyPage.filters ?? lifecycleState.declarations).find((f): boolean => f.id === id)?.label ?? id,
        )
        .join(ui.listSeparator);
      return formatUiMessage(ui.waitingFilterConfirmation, labels);
    }
    return pageReadOnly ? (filterEditing?.reason ?? header.note ?? ui.filtersReadOnly) : header.note;
  });

  function readFilterGroupValue(component: Component): string | undefined {
    if (component.type !== 'filterGroup') {
      return undefined;
    }
    const value = lifecycleState.filterValues.get(component.props.filterId);
    return value?.type === 'dimension' ? value.values[0] : undefined;
  }

  const optionalFilterGroups = $derived(optionalFilterGroupIds(readyPage));

  function handleFilterGroupChange(component: Component, value: string | undefined): void {
    if (component.type !== 'filterGroup') {
      return;
    }
    if (presentation?.component(component.id).enabled !== true) {
      return;
    }
    const declaration = lifecycleState.declarations.find(
      (item): boolean => item.id === component.props.filterId,
    );
    if (declaration?.type === 'dimension') {
      lifecycle.writeDimension(declaration, value === undefined ? [] : [value]);
    }
  }

  type ComponentTextLink = ReturnType<typeof urlSync.textLink> & { disabled: boolean };

  function componentTextLinks(component: Component): ComponentTextLink[] {
    if (component.type !== 'text') {
      return [];
    }
    return (component.props.links ?? [])
      .filter((link): boolean => presentation?.gate(link).eligible !== false)
      .map((link): ComponentTextLink => ({
        ...urlSync.textLink(link),
        disabled: presentation?.gate(link).enabled === false,
      }));
  }
</script>

<div
  class:layout-dashboard={layoutForm === 'dashboard'}
  class:with-report-date-toolbar={leadingDateToolbar}
  class:dashboard-toolbar-hidden={layoutForm === 'dashboard' && toolbarMode === 'hidden'}
  class="page-content"
  data-page-layout-form={layoutForm}
  data-dashboard-toolbar={toolbarMode}
>
  {#snippet headerControls(ids: string[])}
    <FilterBar
      confirmationIds={lifecycleState.confirmationFilters}
      {timeContext}
      onretry={lifecycle.retryCandidates}
      readOnly={filterEditing?.readOnly}
      declarations={ids.flatMap((id): FilterDeclaration | never[] => presentation?.filters.find((f): boolean => f.id === id) ?? [])}
      values={lifecycleState.filterValues}
      candidates={lifecycleState.dimensionCandidates}
      ondimension={lifecycle.writeDimension}
      ontimerange={lifecycle.writeTimeRange}
      onpendingperiod={lifecycle.choosePendingPeriod}
      ontimepoint={lifecycle.writeTimePoint}
      onboolean={lifecycle.writeBoolean}
      onnumberrange={lifecycle.writeNumberRange}
      onsearch={lifecycle.writeSearch}
    />
  {/snippet}

  {#snippet iocHeaderControls(id: string, readOnly: boolean)}
    <FilterBar
      iocHeader
      confirmationIds={lifecycleState.confirmationFilters}
      {timeContext}
      onretry={lifecycle.retryCandidates}
      declarations={(presentation?.filters ?? lifecycleState.declarations).filter(
        (filter): boolean => filter.id === id,
      )}
      values={lifecycleState.filterValues}
      candidates={lifecycleState.dimensionCandidates}
      {readOnly}
      ondimension={iocNav.selectHeaderDimension}
      ontimerange={lifecycle.writeTimeRange}
      onpendingperiod={lifecycle.choosePendingPeriod}
      ontimepoint={lifecycle.writeTimePoint}
      onboolean={lifecycle.writeBoolean}
      onnumberrange={lifecycle.writeNumberRange}
      onsearch={lifecycle.writeSearch}
    />
  {/snippet}

  {#snippet componentContent(component: Component)}
    {@const slots = bindings.componentSnapshots(component)}
    <ComponentRenderer
      {component}
      iocHeader={header.model
        ? {
            model: header.model,
            titleLink: iocNav.headerTitleLink(header.model),
            filterIds: header.primary.map((filter): string => filter.id),
            overflowIds: header.overflow.map((filter): string => filter.id),
            filterRows: header.filterRows,
            controls: iocHeaderControls,
            returnContext: navigation?.returnContext,
            onback: navigation?.back,
            readOnly: pageReadOnly,
            note: headerNote,
          }
        : undefined}
      initialTabs={lifecycleState.initialTabs}
      filterGroupReadOnly={pageReadOnly}
      {headerControls}
      filterGroupValue={readFilterGroupValue}
      optionalFilterGroupIds={optionalFilterGroups}
      onfiltergroup={handleFilterGroupChange}
      headerPeriod={(reportHeader): string | undefined =>
        headerPeriod(
          reportHeader.props,
          lifecycleState.declarations,
          lifecycleState.filterValues,
          compat.legacyReportHeaderPeriod,
          locale,
        )}
      data={bindings.componentData(readyPage, component, slots)}
      snapshot={hostRenderSnapshot(component, slots)}
      pageSnapshots={lifecycleState.snapshots}
      {aiSummary}
      textLinks={componentTextLinks(component)}
      onchartclick={bindings.chartClickHandler(component)}
      onmapback={iocNav.mapBackHandler(component)}
      onmetriclink={bindings.metricLinkHandler(component)}
      metricHref={(row): string | undefined => bindings.componentHref(component, row)}
      onback={navigation?.back}
      table={bindings.tableBinding(readyPage, component, slots)}
      map={iocNav.mapOverride(component)}
      nested={bindings.nestedRender(readyPage)}
    />
  {/snippet}

  {#if compatibleHeader}
    <RuntimeSection section={compatibleHeader} {componentContent} />
  {/if}

  {#if capabilities.filters && hasVisibleFilters(header.content)}
    <div
      data-dashboard-content-filters={layoutForm === 'dashboard' ? true : undefined}
      class:dashboard-content-filters={layoutForm === 'dashboard'}
    >
      <FilterBar
        confirmationIds={lifecycleState.confirmationFilters}
        {timeContext}
        onretry={lifecycle.retryCandidates}
        readOnly={pageReadOnly}
        declarations={header.content}
        values={lifecycleState.filterValues}
        candidates={lifecycleState.dimensionCandidates}
        ondimension={lifecycle.writeDimension}
        ontimerange={lifecycle.writeTimeRange}
        onpendingperiod={lifecycle.choosePendingPeriod}
        ontimepoint={lifecycle.writeTimePoint}
        onboolean={lifecycle.writeBoolean}
        onnumberrange={lifecycle.writeNumberRange}
        onsearch={lifecycle.writeSearch}
      />
    </div>
  {/if}

  {#if !sectionsContent && leadingId}
    <div
      class="page-sections"
      data-leading-header-section
      data-ioc-dedicated-header={readyPage.sections[0]?.components.length === 1 &&
      !readyPage.sections[0]?.title
        ? true
        : undefined}
    >
      {#each projectedSections.filter((item): boolean => item.id === leadingId) as section (section.id)}
        <RuntimeSection
          {section}
          {componentContent}
          hidden={!activeSections.some((item): boolean => item.id === section.id)}
        />
      {/each}
    </div>
  {/if}

  {#if readyPage.sectionGroups || readyPage.sectionAnchors}
    <nav class="section-navigation" aria-label={ui.sectionNavigationAria}>
      {#each (readyPage.sectionGroups ?? []).filter((item): boolean => presentation?.groups.get(item.id)?.eligible !== false) as group (group.id)}
        <button
          type="button"
          data-section-group={group.id}
          aria-pressed={selectedSectionGroup(readyPage, lifecycleState.selectedGroup) === group.id}
          onclick={(): void => lifecycle.selectGroup(group.id)}
        >
          {group.label}
        </button>
      {/each}
      {#each (readyPage.sectionAnchors ?? []).filter(
        (item): boolean => presentation?.sectionGates.get(item.sectionId)?.eligible !== false,
      ) as anchor (anchor.sectionId)}
        <button
          type="button"
          data-section-anchor={anchor.sectionId}
          onclick={(): void => onLocateSection(readyPage, anchor.sectionId)}
        >
          {anchor.label}
        </button>
      {/each}
    </nav>
  {/if}

  <div class="page-sections">
    {#if sectionsContent}
      {@render sectionsContent(activeSections, componentContent)}
    {:else}
      {#each projectedSections.filter((item): boolean => item.id !== leadingId) as section (section.id)}
        <RuntimeSection
          {section}
          {componentContent}
          hidden={!activeSections.some((item): boolean => item.id === section.id)}
        />
      {/each}
    {/if}
  </div>
</div>

<style>
  .section-navigation {
    display: flex;
    flex-wrap: wrap;
    gap: var(--mc-space-sm, 0.5rem);
    padding: var(--mc-space-sm, 0.5rem) var(--mc-page-content-padding-inline);
  }
  .section-navigation button {
    font: inherit;
    color: var(--mc-color-text);
    background: var(--mc-color-surface);
    border: thin solid var(--mc-color-border);
    border-radius: var(--mc-radius-cell);
    padding: var(--mc-space-sm, 0.5rem);
    overflow-wrap: anywhere;
    max-width: 100%;
    cursor: pointer;
  }
  .section-navigation button[aria-pressed='true'] {
    color: var(--mc-color-surface);
    background: var(--mc-color-primary);
  }
  .section-navigation button:focus-visible {
    outline: auto;
  }
  .page-content {
    --mc-page-content-padding-block-start: 28px;
    --mc-page-content-padding-inline: 18px;

    width: 100%;
    max-width: 75rem;
    box-sizing: border-box;
    margin: 0 auto;
    min-height: 100vh;
    padding: var(--mc-page-content-padding-block-start)
      var(--mc-page-content-padding-inline) 54px;
    background: var(--mc-color-canvas);
  }
  .page-content.with-report-date-toolbar {
    --mc-page-content-padding-block-start: 0px;
    --mc-report-date-toolbar-margin-inline: calc(-1 * var(--mc-page-content-padding-inline));
  }
  .page-content[data-page-layout-form='report'] {
    --mc-card-title-font-size: 16px;
    --mc-card-title-font-weight: 600;
    --mc-card-title-line-height: 24px;
    --mc-card-title-color: var(--mc-color-report-heading, #121e3b);
    --mc-card-title-margin-bottom: 14px;
    --mc-chart-title-margin-bottom: 16px;
    --mc-table-heading-min-height: 24px;
    --mc-white-card-border: 1px solid var(--mc-color-report-content-frame, #d4d5ff);
    --mc-white-card-padding: 16px 18px;
    --mc-white-card-radius: var(--mc-radius-report-content, 12px);
    --mc-white-card-border-color: var(--mc-color-report-content-frame, #d4d5ff);
  }
  /* 看板形态:占满宿主给出的全部宽度,中性画布,分区之间只靠间距分隔。
     报表形态的定宽居中与浅蓝画布留在 `.page-content` 缺省规则里不动,
     两档的差别全部落在这一处,分区内部的 12 列网格两档共用。

     ==== 这一处就是「按页面布局形态生效的 token 通道」的唯一定义点 ====
     规则只有两条,新增量之前先对着它判一次:
     ① 只有「两档形态取值不同」和「跨文件下发」两类量走 --mc-,其余保持字面量;
     ② 报表形态的取值一律留在**消费点的 var() 缺省值**里,不在这里也不在
        `.runtime-view` 根部重复一遍。因此这个块只增不改:块里出现的每一行
        都是看板档,把某一行删掉就退回报表档,报表形态因此不可能被这里改到。
     消费点跨包时(色板、卡片标题、筛选控件铬)名字仍以这里为真源,
     不允许任一消费方改自己的缺省字面量来「就地调档」。 */
  .page-content.layout-dashboard {
    /* 看板中性浅灰辅面，避免继承 Report 淡蓝紫 #f1f4ff。 */
    --mc-color-surface-subtle: #f5f5f5;
    /* 白色内容容器里的指标卡，复用指标文字连接卡的外框。 */
    --mc-white-card-border: 1px solid rgb(0 0 0 / 0.1);
    --mc-white-card-padding: 20px;
    --mc-white-card-radius: 16px;
    --mc-white-card-border-color: rgb(0 0 0 / 0.1);
    --mc-white-metric-panel-border-width: 1px;
    --mc-metric-card-padding: 16px 20px;
    --mc-metric-card-radius: var(--mc-radius-section);
    --mc-page-content-padding-block-start: 0;
    --mc-page-content-padding-inline: 0;
    --mc-page-sections-margin-top: 0;
    --mc-section-card-padding: 16px 20px 20px;
    --mc-section-card-title-margin: 0 0 12px;
    --mc-section-card-title-color: #191919;
    --mc-section-card-title-font-size: 16px;
    --mc-section-card-title-font-weight: 500;
    --mc-section-card-title-line-height: 24px;
    --mc-section-card-grid-gap: 16px;
    --mc-section-card-grid-column-gap: 16px;
    --mc-section-plain-grid-gap: 16px;
    --mc-section-plain-grid-column-gap: 16px;
    --mc-metric-panel-surface: var(--mc-color-surface);
    --mc-metric-panel-radius: var(--mc-radius-section);
    --mc-metric-panel-padding: 16px 20px;
    --mc-gauge-surface: var(--mc-color-surface);
    --mc-gauge-radius: var(--mc-radius-section);
    --mc-gauge-padding: 16px 12px;
    --mc-section-default-padding: 0;
    --mc-section-default-surface: transparent;
    --mc-section-default-shadow: none;
    --mc-cell-padding: 16px 20px 20px;
    --mc-cell-radius: var(--mc-radius-section);
    --mc-cell-shadow: none;
    --mc-field-text-body-surface: rgb(0 0 0 / 0.03);
    --mc-field-text-body-radius: 8px;
    --mc-field-text-body-padding: 14px 17px;

    /* 图表色板。不是 CSS 声明而是要塞进 ECharts option 的数据,由图表组件从
       自己的绘图容器读计算样式(见 widgets/src/shared/chart-palette.ts)。
       报表形态不定义这两个名字,图表因此沿用图表库内置色板与连续渐变。 */
    --mc-chart-categorical-colors: #5b72ea, #3cc6c1, #fec72a, #4ba0f7;
    /* 分档色从**高档到低档**;档数由色列长度决定。 */
    --mc-chart-map-scale-colors: #7184e7, #acb9f0, #d9dff6, rgba(0, 0, 0, 0.05);

    /* 卡面无边框:宽度归零而不是把颜色改透明,否则留下 1px 占位。 */
    --mc-cell-border-width: 0;
    --mc-metric-panel-border-width: 0;
    --mc-gauge-border: 0;

    /* 卡内分隔线 */
    --mc-cell-divider-color: #dcdbdb;

    /* 组件卡片标题:报表形态下这一族在十个文件里各有一套字号字重,
       看板形态收敛成同一档。 */
    --mc-card-title-font-size: 16px;
    --mc-card-title-font-weight: 500;
    --mc-card-title-line-height: 24px;
    --mc-card-title-color: #191919;

    /* 页面标题(字号两档同为 24px,不设量) */
    --mc-page-title-font-weight: 500;
    --mc-page-title-line-height: 36px;
    --mc-page-title-color: #191919;

    /* 指标行:标签、大数字、数值单位 */
    --mc-metric-label-font-size: 14px;
    --mc-metric-label-line-height: 20px;
    --mc-metric-label-color: var(--mc-color-report-text);
    --mc-metric-value-font-size: 28px;
    --mc-metric-value-font-weight: 400;
    --mc-metric-value-line-height: 34px;
    --mc-metric-value-color: var(--mc-color-report-text);
    --mc-metric-unit-font-size: 14px;
    --mc-metric-unit-font-weight: 400;
    --mc-metric-unit-line-height: 20px;
    --mc-metric-unit-color: var(--mc-color-report-text);

    /* 表格:表头高度与底色、行高、横竖分隔线同色 */
    --mc-table-header-row-height: 64px;
    --mc-table-header-surface: rgb(0 0 0 / 0.05);
    --mc-table-header-border: rgb(0 0 0 / 0.15);
    --mc-table-row-height: 48px;
    --mc-table-cell-border: rgb(0 0 0 / 0.15);

    /* Tab:整条底边着色的下划线页签换成短指示条,轨保留 1px */
    --mc-tab-font-size: 16px;
    --mc-tab-active-font-weight: 500;
    --mc-tab-active-color: var(--mc-color-report-text);
    --mc-tab-active-underline-color: transparent;
    --mc-tab-indicator: linear-gradient(currentcolor, currentcolor) bottom center /
      32px 2px no-repeat border-box;
    --mc-tab-track-color: rgb(25 25 25 / 0.1);

    /* 筛选控件:字段名不再外置,当前值自己就是控件的所指 */
    --mc-filter-font-size: 14px;
    --mc-filter-control-min-width: 220px;
    --mc-filter-control-height: 34px;
    --mc-filter-control-radius: 6px;
    --mc-filter-control-border-color: #c2c2c2;
    --mc-filter-label-display: none;

    /* 长文本正文行高(冻结基线 R3-3) */
    --mc-field-text-body-line-height: 28px;

    max-width: none;
    padding: var(--mc-page-content-padding-block-start)
      var(--mc-page-content-padding-inline);
    color: var(--mc-color-report-text);
    background: var(--mc-color-dashboard-canvas);
  }
  .page-content.layout-dashboard :global(h3.mc-data-heading) {
    font-family: 'PingFang SC', sans-serif;
    font-style: normal;
    font-weight: 600;
    letter-spacing: 0;
    text-align: left;
  }
  .page-content.layout-dashboard.dashboard-toolbar-hidden {
    --mc-page-sections-margin-top: 0;
  }
  .dashboard-content-filters {
    --mc-filter-bar-flex: 1;
    --mc-filter-bar-padding: 0;
    --mc-filter-bar-margin: 0;
    --mc-filter-bar-background: transparent;
    --mc-filter-bar-border: 0;
    --mc-filter-bar-radius: 0;

    display: flex;
    padding: 16px 24px 0 23px;
  }
  .page-sections {
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin-top: var(--mc-page-sections-margin-top, 0);
  }
  .page-sections:global([data-ioc-native-sticky]) {
    position: sticky;
    top: 0;
    z-index: 66;
  }
  /* 报表页头及包含正文组件的看板首分区与后续正文之间保留分区间距。 */
  .page-content[data-page-layout-form='report']
    > .page-sections[data-leading-header-section]:has(> :global([data-section-id]:not([hidden])))
    + .page-sections:has(> :global([data-section-id]:not([hidden]))),
  .page-content.layout-dashboard
    > .page-sections[data-leading-header-section]:has(
      > :global([data-section-id]:not([hidden]) > .section-grid [data-component-type]:not([data-component-type='iocHeader']))
    )
    + .page-sections:has(> :global([data-section-id]:not([hidden]))) {
    margin-top: 16px;
  }
  .page-content.layout-dashboard > .page-sections {
    --mc-page-sections-padding-left: 23px;
    --mc-page-sections-padding-right: 24px;

    /* 看板内容轨只保留 23/24px 非对称页面内距；实际宽度始终由宿主容器决定。 */
    padding-right: var(--mc-page-sections-padding-right);
    padding-left: var(--mc-page-sections-padding-left);
  }
  .page-content.layout-dashboard[data-dashboard-toolbar='compact'] {
    --mc-page-sections-margin-top: 0;
  }
  .page-content.layout-dashboard[data-dashboard-toolbar='compact'] > .page-sections {
    --mc-page-sections-padding-left: 24px;

    padding-bottom: 24px;
  }
  @container mc-runtime (max-width: 1050px) {
    .page-content {
      --mc-page-content-padding-inline: 12px;
    }
  }
</style>
