<svelte:options css="injected" />
<script lang="ts">
  import type { Page } from '@metriccanvas/page';
  import { DEFAULT_LOCALE, findIocRegionFilter, normalizeLocale } from '@metriccanvas/page/internal';
  import { onDestroy, tick, untrack } from 'svelte';
  import { compilePresentation, withExportPermission } from '../../runtime/src/internal';
  import type { RuntimeSurfaceProps } from './composition-types';
  import { filterTextPage, periodFactPage } from './filter-text';
  import { visiblePendingPeriodModes } from './filters/pending-period-mode';
  import MetricDefinitionLayer from './metric-definition/MetricDefinitionLayer.svelte';
  import { resolveMetricScrollTarget } from './metric-row-action';
  import { withReportView } from './report-export/report-view';
  import { warnRuntimeFallback } from './runtime-errors';
  import { sectionGroupFor } from './section-navigation';
  import { SurfaceComponentBindings } from './surface/component-bindings';
  import { DetailModalController } from './surface/detail-modal-controller';
  import { SurfaceExportController } from './surface/page-export';
  import { IocNavigationController } from './surface/ioc-navigation-controller';
  import { localizeRuntimeDeclaration } from './surface/page-document-init';
  import { PageLifecycleController } from './surface/page-lifecycle';
  import { createSurfaceStores, registerSurfaceContexts } from './surface/runtime-contexts';
  import { createScrollStabilizer, findScrollTargetElement } from './surface/scroll-stabilizer';
  import SurfaceDetailModal from './surface/SurfaceDetailModal.svelte';
  import SurfacePageContent from './surface/SurfacePageContent.svelte';
  import SurfaceStatusView from './surface/SurfaceStatusView.svelte';
  import {
    createLifecycleView,
    DATA_LIFECYCLE_KEYS,
    type DetailModalSnapshot,
    FILTER_LIFECYCLE_KEYS,
    type IocNavigationSnapshot,
    NAV_LIFECYCLE_KEYS,
    type PageState,
    patchTouches,
    type SurfaceExportSnapshot,
    type SurfaceLifecycleSnapshot,
    type UrlSyncSnapshot,
  } from './surface/types';
  import { targetInputKeyForPage, UrlParamSyncController } from './surface/url-param-sync';
  import { mergeTableSortOrders } from './table/sort-orders';
  import { mergeValueSets } from './value-sets';
  import type { ReportDownloadOptions } from './types';

  const rowScopeInstanceId = $props.id();

  let {
    document,
    hostCanExport,
    exportHandler,
    displayInputs,
    displayDictionaries,
    sortOrders,
    valueSets,
    sectionsContent,
    dataGateway,
    regionMap,
    aiSummary,
    initialSearch = '',
    navigation,
    filterEditing,
    onevent,
    onAuthRequired,
    pageRevisionId,
    execution,
    locale,
    headerSharedState,
  }: RuntimeSurfaceProps = $props();

  function readRegionCandidates() {
    void lifecycleState.dimensionCandidates;
    if (lifecycleState.pageState.phase !== 'ready') {
      return undefined;
    }
    const declaration = findIocRegionFilter(lifecycleState.pageState.page);
    return declaration ? lifecycle.sourceFilterCandidatesFor(declaration) : undefined;
  }

  function readResolvedSortOrders() {
    return mergeTableSortOrders(sortOrders, readRegionCandidates());
  }

  function readResolvedValueSets() {
    return mergeValueSets(valueSets, readRegionCandidates());
  }

  const activeLocale = $derived(normalizeLocale(locale));

  let surfaceRoot: HTMLDivElement | undefined;
  const { liveViewports, summaryCapture } = createSurfaceStores();
  const scrollStabilizer = createScrollStabilizer();

  const urlSync: UrlParamSyncController = new UrlParamSyncController({
    getPageState: () => lifecycleState.pageState,
    getDeclarationPage: () => lifecycle.currentDeclarationPage,
    getDeclarations: () => lifecycleState.declarations,
    getPreparingFilters: (): string[] => lifecycleState.preparingFilters,
    getBlockedFilters: (): string[] => lifecycleState.blockedFilters,
    getFilterValues: () => lifecycleState.filterValues,
    getPageParams: () => lifecycleState.pageParams,
    getCandidateClock: (): Date => lifecycleState.candidateClock,
    getFilterState: () => lifecycle.currentFilterState,
    getInitialSearch: (): string => lifecycle.currentAppliedInput?.initialSearch ?? '',
    getNavigation: () => navigation,
    getEmit: () => onevent,
    getSnapshot: () => navState,
    setPendingOffice: (office): void => iocNav.setPendingOffice(office),
    onChange: (next): void => {
      navState = next;
    },
  });

  const iocNav: IocNavigationController = new IocNavigationController({
    getPageState: () => lifecycleState.pageState,
    getInitializing: (): boolean => lifecycleState.initializing,
    getDeclarations: () => lifecycleState.declarations,
    getFilterValues: () => lifecycleState.filterValues,
    getFilterEditingReadOnly: (): boolean | undefined => filterEditing?.readOnly,
    getRegionMap: () => regionMap,
    getPresentation: () => presentation,
    getEmit: () => onevent,
    sourceFilterCandidates: (declaration) => lifecycle.sourceFilterCandidatesFor(declaration),
    writeDimension: (declaration, values, level): void =>
      lifecycle.writeDimension(declaration, values, level),
    targetResult: (target, row, filters, verifiedRegion) =>
      urlSync.targetResult(target, row, filters, verifiedRegion),
    navigate: (href, event, entry, office): void => urlSync.navigate(href, event, entry, office),
    textLink: (link) => urlSync.textLink(link),
    setNavigationMessage: (message): void => urlSync.setNavigationMessage(message),
    onChange: (next): void => {
      iocState = next;
    },
  });

  const detailModal: DetailModalController = new DetailModalController({
    getPageState: () => lifecycleState.pageState,
    getDeclarationPage: () => lifecycle.currentDeclarationPage,
    getSnapshots: () => lifecycleState.snapshots,
    getFilterValues: () => lifecycleState.filterValues,
    getPageParams: () => lifecycleState.pageParams,
    getPreparingFilters: (): string[] => lifecycleState.preparingFilters,
    getActiveGateway: () => lifecycle.currentGateway,
    getPresentation: () => presentation,
    getSurfaceRoot: () => surfaceRoot,
    getLocale: (): string => activeLocale,
    actionAllowed: (component, action, row): boolean => bindings.actionAllowed(component, action, row),
    visibleTableRows: (component) => bindings.visibleTableRows(component),
    onChange: (next): void => {
      detailState = next;
    },
  });

  const surfaceExport: SurfaceExportController = new SurfaceExportController({
    getPageState: () => lifecycleState.pageState,
    getDeclarationPage: () => lifecycle.currentDeclarationPage,
    getDeclarations: () => lifecycleState.declarations,
    getInitializing: (): boolean => lifecycleState.initializing,
    getHostCanExport: (): boolean | undefined => hostCanExport,
    getExportHandler: () => exportHandler,
    getStream: () => lifecycle.currentStream,
    getSurfaceRoot: () => surfaceRoot,
    getActiveGateway: () => lifecycle.currentGateway,
    getDisplaySnapshot: () => displaySnapshot,
    getFilterRevision: (): number => lifecycleState.filterRevision,
    getFilterValues: () => lifecycleState.filterValues,
    getPageParams: () => lifecycleState.pageParams,
    getSnapshots: () => lifecycleState.snapshots,
    getBlockedFilters: (): string[] => lifecycleState.blockedFilters,
    getTableViews: () => lifecycleState.tableViews,
    getAppliedTableHeaderFilters: () => lifecycleState.appliedTableHeaderFilters,
    getTableController: () => lifecycle.currentTableController,
    getRegionMap: () => regionMap,
    getDisplayDictionaries: () => displayDictionaries,
    getSortOrders: () => readResolvedSortOrders(),
    getValueSets: () => readResolvedValueSets(),
    getLiveViewports: () => liveViewports,
    getSummaryCapture: () => summaryCapture,
    getLocale: (): string => activeLocale,
    getLocalizedPage: () => localizedReadyPage,
    sourceFilterCandidates: (declaration) => lifecycle.sourceFilterCandidatesFor(declaration),
    currentRegionMapSelection: () => iocNav.currentRegionMapSelection(),
    actionAllowed: (component, action, row): boolean => bindings.actionAllowed(component, action, row),
    adapters: { withReportView },
    onChange: (next): void => {
      exportState = next;
    },
  });

  export function downloadReport(options?: ReportDownloadOptions): Promise<void> {
    return surfaceExport.downloadProgrammaticReport(options);
  }

  export function downloadReportPdf(): Promise<void> {
    return surfaceExport.downloadReportPdf();
  }

  const lifecycle: PageLifecycleController = new PageLifecycleController({
    getDisplaySnapshot: () => displaySnapshot,
    getValueSets: () => readResolvedValueSets(),
    getFilterEditingReadOnly: (): boolean | undefined => filterEditing?.readOnly,
    getAiSummary: () => untrack(() => aiSummary),
    getHeaderSharedState: () => untrack(() => headerSharedState),
    getOnAuthRequired: () => untrack(() => onAuthRequired),
    getOnEvent: () => untrack(() => onevent),
    getPresentation: () => presentation,
    getLocale: (): string => activeLocale,
    urlSync,
    iocNav,
    closeDetail: (restoreFocus): void => untrack((): void => detailModal.closeDetail(restoreFocus)),
    resetExports: (): void => surfaceExport.reset(),
    scrollToTarget: (page, targetId, sourceId): void => {
      void scrollToMetricTarget(page, targetId, sourceId);
    },
    cancelBlockedExports: (page): void => surfaceExport.cancelBlockedExports(page),
    clearSummaryCapture: (): void => summaryCapture.clear(),
    onChange: (next, patch): void => {
      if ('pageState' in patch) {
        pageState = next.pageState;
      }
      if ('initializing' in patch) {
        initializing = next.initializing;
      }
      if ('sourceSnapshot' in patch) {
        sourceSnapshot = next.sourceSnapshot;
      }
      if (patchTouches(patch, DATA_LIFECYCLE_KEYS)) {
        dataSlice = next;
      }
      if (patchTouches(patch, FILTER_LIFECYCLE_KEYS)) {
        filterSlice = next;
      }
      if (patchTouches(patch, NAV_LIFECYCLE_KEYS)) {
        navSlice = next;
      }
    },
  });

  const bindings: SurfaceComponentBindings = new SurfaceComponentBindings({
    rowScopeInstanceId,
    getLifecycleState: () => lifecycleState,
    getExportState: () => exportState,
    getDisplaySnapshot: () => displaySnapshot,
    getPresentation: () => presentation,
    getStream: () => lifecycle.currentStream,
    getActiveGateway: () => lifecycle.currentGateway,
    getTableController: () => lifecycle.currentTableController,
    getDisplayDictionaries: () => displayDictionaries,
    getSortOrders: () => sortOrders,
    getValueSets: () => valueSets,
    getRegionCandidates: () => readRegionCandidates(),
    writeFilter: (filterId, value) => lifecycle.currentFilterState?.write(filterId, value),
    writeManyFilters: (updates) => lifecycle.currentFilterState?.writeMany(updates),
    urlSync,
    iocNav,
    detailModal,
    exportController: surfaceExport,
  });

  let pageState = $state.raw<PageState>(lifecycle.snapshot.pageState);
  let initializing = $state(lifecycle.snapshot.initializing);
  let sourceSnapshot = $state.raw(lifecycle.snapshot.sourceSnapshot);
  let dataSlice = $state.raw<SurfaceLifecycleSnapshot>(lifecycle.snapshot);
  let filterSlice = $state.raw<SurfaceLifecycleSnapshot>(lifecycle.snapshot);
  let navSlice = $state.raw<SurfaceLifecycleSnapshot>(lifecycle.snapshot);
  const lifecycleState: SurfaceLifecycleSnapshot = createLifecycleView({
    getPageState: () => pageState,
    getInitializing: (): boolean => initializing,
    getSourceSnapshot: () => sourceSnapshot,
    getDataSlice: () => dataSlice,
    getFilterSlice: () => filterSlice,
    getNavSlice: () => navSlice,
  });
  let navState = $state.raw<UrlSyncSnapshot>(urlSync.snapshot);
  let iocState = $state.raw<IocNavigationSnapshot>(iocNav.snapshot);
  let detailState = $state.raw<DetailModalSnapshot>(detailModal.snapshot);
  let exportState = $state.raw<SurfaceExportSnapshot>(surfaceExport.snapshot);

  const pendingPeriodModes = $derived(
    visiblePendingPeriodModes(
      lifecycleState.preparingFilters,
      lifecycleState.initialPeriodModes,
      lifecycleState.chosenPendingPeriods,
    ),
  );
  const displaySnapshot = $derived(
    withExportPermission(lifecycleState.sourceSnapshot, hostCanExport),
  );
  const localizedReadyPage = $derived.by(() => {
    if (lifecycleState.pageState.phase !== 'ready') {
      return null;
    }
    const ready = lifecycleState.pageState.page;
    const sourceLocale = normalizeLocale(ready.i18n?.defaultLocale ?? DEFAULT_LOCALE);
    if (activeLocale === sourceLocale) {
      return ready;
    }
    const base = lifecycle.currentDeclarationPage ?? ready;
    const { localized, usages } = localizeRuntimeDeclaration(
      base,
      lifecycle.currentRawDocument,
      lifecycle.currentResolvedParams,
      lifecycle.currentTextBindings,
      activeLocale,
    );
    return periodFactPage(
      filterTextPage(
        localized,
        usages,
        lifecycleState.filterValues,
        new Set(lifecycleState.preparingFilters),
        activeLocale,
      ),
      displaySnapshot,
      lifecycleState.filterRevision,
      activeLocale,
    );
  });
  const presentationProgram = $derived(
    localizedReadyPage ? compilePresentation(localizedReadyPage) : null,
  );
  const presentation = $derived(
    presentationProgram?.evaluate(
      {
        filters: lifecycleState.filterValues,
        filterRevision: lifecycleState.filterRevision,
        displaySnapshot,
      },
      pendingPeriodModes,
    ) ?? null,
  );
  const timeContext = $derived({
    snapshot: displaySnapshot,
    revision: lifecycleState.filterRevision,
    pending: lifecycleState.preparingFilters,
    periodModes: pendingPeriodModes,
    initializing: lifecycleState.initializing,
    finalizationDates: lifecycleState.resolvedFinalizationDates,
  });
  const targetInputKey = $derived(targetInputKeyForPage(lifecycleState.pageState));

  registerSurfaceContexts({
    retainedScreenData: lifecycle.retainedScreenData,
    liveViewports,
    summaryCapture,
    lifecycle,
    exportController: surfaceExport,
    getLifecycleState: () => lifecycleState,
    getExportState: () => exportState,
    getPresentation: () => presentation,
    getRegionMap: () => regionMap,
    getDisplayDictionaries: () => displayDictionaries,
    getSortOrders: () => readResolvedSortOrders(),
    getValueSets: () => readResolvedValueSets(),
    getExportHandler: () => exportHandler,
    getHostCanExport: (): boolean | undefined => hostCanExport,
    getDocument: () => document,
    getPageRevisionId: (): string | undefined => pageRevisionId,
    getLocale: (): string => activeLocale,
    currentRegionMapSelection: iocNav.currentRegionMapSelection,
  });

  $effect(() => {
    const hrefs = JSON.parse(targetInputKey) as string[];
    const provider = navigation?.resolveTargetInputs;
    return untrack(() => urlSync.loadTargetInputs(hrefs, provider));
  });
  $effect((): void => {
    void presentation;
    if (lifecycleState.pageState.phase === 'ready') {
      const page = lifecycleState.pageState.page;
      untrack((): void => lifecycle.syncPresentation(page));
    }
  });
  $effect(() => {
    const source = displayInputs;
    return untrack(() => lifecycle.subscribeDisplayInputs(source));
  });
  $effect((): void => {
    void lifecycleState.pageState;
    void lifecycleState.selectedGroup;
    const currentPresentation = presentation;
    untrack((): void => lifecycle.reconcileSelectedGroup(currentPresentation));
  });
  $effect((): void => {
    if (!detailState.detailOrigin || !detailState.openDetail || !presentation) {
      return;
    }
    detailModal.reconcileOrigin();
  });
  $effect((): void => {
    const next = {
      document,
      dataGateway,
      initialSearch,
      pageRevisionId,
      execution,
    };
    const adapter = navigation;
    const emit = onevent;
    untrack((): void => {
      scrollStabilizer.cancel();
      lifecycle.applySessionInput(next, adapter, emit);
    });
  });

  let lastNotifiedLocale: string | undefined;
  $effect((): void => {
    const currentLocale = activeLocale;
    if (lastNotifiedLocale !== undefined && lastNotifiedLocale !== currentLocale) {
      untrack((): void => lifecycle.notifyLocaleChange());
    }
    lastNotifiedLocale = currentLocale;
  });

  onDestroy((): void => {
    scrollStabilizer.cancel();
    surfaceExport.dispose();
    lifecycle.destroy();
    detailModal.closeDetail(false);
  });

  async function locateSection(page: Page, sectionId: string): Promise<void> {
    const currentSession = lifecycle.currentSession;
    const targetGroup = sectionGroupFor(page, sectionId);
    if (targetGroup) {
      lifecycle.selectGroup(targetGroup);
    }
    await tick();
    if (lifecycle.currentSession !== currentSession || !surfaceRoot) {
      return;
    }
    const root = surfaceRoot;
    scrollStabilizer.scrollTo(
      (): HTMLElement | undefined =>
        lifecycle.currentSession === currentSession
          ? findScrollTargetElement(root, { kind: 'section', sectionId, ambiguous: false })
          : undefined,
      root,
      { smooth: false },
    );
  }

  async function scrollToMetricTarget(page: Page, targetId: string, sourceId: string): Promise<void> {
    const resolved = resolveMetricScrollTarget(page, targetId);
    if (!resolved) {
      return;
    }
    if (resolved.ambiguous) {
      warnRuntimeFallback(
        'metricCard.scrollTo',
        `scrollTo 目标 "${targetId}" 同时命中组件 ID 与分区 ID，运行时优先滚动到组件`,
        { targetId, sectionId: resolved.sectionId, componentId: resolved.componentId },
      );
    }
    if (resolved.kind === 'component' && presentation?.component(targetId).enabled === false) {
      return;
    }
    const currentSession = lifecycle.currentSession;
    const targetGroup = sectionGroupFor(page, resolved.sectionId);
    if (targetGroup) {
      lifecycle.selectGroup(targetGroup);
    }
    if (resolved.tabTarget) {
      lifecycle.selectTabFromMetric(
        sourceId,
        resolved.tabTarget.componentId,
        resolved.tabTarget.tabId,
      );
    }
    await tick();
    if (lifecycle.currentSession !== currentSession || !surfaceRoot) {
      return;
    }
    const root = surfaceRoot;
    scrollStabilizer.scrollTo(
      (): HTMLElement | undefined =>
        lifecycle.currentSession === currentSession
          ? findScrollTargetElement(root, resolved)
          : undefined,
      root,
      { smooth: true },
    );
  }
</script>

<div
  class="runtime-view"
  data-locale={activeLocale}
  data-initializing={lifecycleState.initializing && lifecycleState.pageState.phase === 'ready' ? '' : undefined}
  data-runtime-navigation={navigation?.navigate ? true : undefined}
  bind:this={surfaceRoot}
>
  <MetricDefinitionLayer fetchDefinitions={lifecycleState.fetchMetricDefinitions} tabs={lifecycleState.tabSelections}>
    {#if navState.navigationMessage}<p role="alert" data-navigation-error>{navState.navigationMessage}</p>{/if}
    {#if iocState.regionURLIssue}<p role="alert">{iocState.regionURLIssue}</p>{/if}
    {#if lifecycleState.pageState.phase === 'ready' && localizedReadyPage}
      <SurfacePageContent
        readyPage={localizedReadyPage}
        capabilities={lifecycleState.pageState.capabilities}
        {lifecycleState} {presentation} {timeContext} {sectionsContent} {aiSummary} {navigation} {filterEditing}
        {lifecycle} {bindings} {iocNav} {urlSync}
        onLocateSection={locateSection}
      />
    {:else if lifecycleState.pageState.phase !== 'ready'}
      <SurfaceStatusView pageState={lifecycleState.pageState} />
    {/if}
    <SurfaceDetailModal {detailState} {displaySnapshot} filterRevision={lifecycleState.filterRevision} controller={detailModal} />
  </MetricDefinitionLayer>
</div>

<style>
  .runtime-view {
    position: relative;
    container: mc-runtime / inline-size;

    --mc-color-canvas: #daeaff;
    /* 看板形态画布:中性灰,让白色分区自己成为模块边界。 */
    --mc-color-dashboard-canvas: #f8f8f8;
    --mc-color-surface: #fff;
    --mc-color-surface-subtle: #f1f4ff;
    --mc-color-text: #18181b;
    --mc-color-text-strong: #0f1a4d;
    --mc-color-muted: #71717a;
    --mc-color-primary: #08359e;
    --mc-color-accent: #4f46e5;
    --mc-color-border: #e4e4e7;
    --mc-color-danger: #b91c1c;
    --mc-color-positive: #52c41a;
    --mc-color-negative: #f5222d;
    --mc-color-report-positive: #5cb300;
    --mc-color-report-negative: #f21e1e;
    --mc-color-report-heading: #121e3b;
    --mc-color-report-text: #191919;
    --mc-color-report-rank-muted: #697386;
    --mc-color-report-description: #595959;
    --mc-color-report-badge: #1476ff;
    --mc-color-report-badge-surface: #e8f1ff;
    --mc-color-report-header-accent: #2098ff;
    --mc-color-report-content-frame: #d4d5ff;
    --mc-color-report-content-surface: #fcfcff;
    --mc-font-size-report-level-3: 20px;
    --mc-font-size-report-level-4: 18px;
    --mc-radius-cell: 10px;
    --mc-radius-report-content: 12px;
    --mc-radius-section: 16px;
    /* 分区面板外观真源:RuntimeSection(container-panel)、ReportHeader 摘要区
       与 MetricCard 渐变变体共用。角度与色标位置换算自 Pixso SVG 的线性渐变向量。 */
    --mc-section-gradient: linear-gradient(
      204deg,
      rgb(218 214 255) 4%,
      rgb(189 213 255) 45%
    );
    --mc-section-panel-padding: 15px 28px 29px;
    --mc-section-panel-background: var(--mc-section-gradient);
    --mc-section-panel-radius: 20px;

    /* 分区居中图标标题真源:RuntimeSection、ReportHeader 摘要标题、TextBlock(heading) 共用。 */
    --mc-section-title-gap: 12px;
    --mc-section-title-font-size: 32px;
    --mc-section-title-font-weight: 600;
    --mc-section-title-line-height: 50px;
    --mc-section-title-icon-size: 20px;

    /* 摘要块(insight)外观真源:TextBlock(insight) 与 AI 总结 View 共用。 */
    --mc-insight-padding: 15px 18px 15px 15px;
    --mc-insight-radius: 16px;
    --mc-insight-heading-margin: 0 0 15px 5px;
    --mc-insight-heading-font-size: 20px;
    --mc-insight-heading-line-height: 25px;
    --mc-insight-body-padding: 9px 27px 12px 12px;
    --mc-insight-body-radius: 8px;
    --mc-insight-body-font-size: 18px;
    --mc-insight-body-line-height: 30px;

    width: 100%;
    min-width: 0;
    color: var(--mc-color-text);
    font-family:
      -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB',
      'Microsoft YaHei', sans-serif;
  }
  .runtime-view :global(*) {
    box-sizing: border-box;
  }
</style>
