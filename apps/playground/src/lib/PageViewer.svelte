<script lang="ts">
  import { onDestroy } from 'svelte';
  import { browser } from '$app/environment';
  import { goto, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { createMetricDefinitionPreview } from '../../fixtures/metric-definition-tip';
  import { createAsyncPreparationPreview } from '../../fixtures/async-preparation';
  import { createKeylessChildPreview } from '../../fixtures/child-keyless';
  import { createIndependentRequestsPreview } from '../../fixtures/independent-query-preview';
  import { createFinalizationPreview } from '../../fixtures/finalization';
  import { createMonthlyReportPreview } from '../../fixtures/report-monthly';
  import { createPeriodAggregationPreview } from '../../fixtures/period-aggregation';
  import { createExecutionEfficiencyTabPreview } from '../../fixtures/execution-efficiency-tab-demo';
  import { createIocHeaderControlsPreview } from '../../fixtures/ioc-header-controls';
  import { createSourceCandidatesPreview } from '../../fixtures/source-candidates';
  import { createRegionURLGateway } from '../../fixtures/region-url';
  import { createGlobalBenchmarkPreview } from '../../fixtures/global-benchmark';
  import { createRowCachePreview } from '../../fixtures/row-expansion-cache';
  import { createPagedJoinPreview } from '../../fixtures/query-join-gateway';
  import { createGoldenL1Preview } from '../../fixtures/golden-l1-preview';
  import { createContractPreviewGateway } from '../../fixtures/contract-closure-search';
  import { createPeriodComparisonPreview } from '../../fixtures/period-comparison';
  import { createQueryComparisonPreview } from '../../fixtures/query-comparison-gateway';
  import {
    createFullQueryCandidatesPreview,
    createHttpCandidatePreview,
  } from '../../fixtures/full-query-candidates';
  import { createTableRecoveryPreview } from '../../fixtures/table-recovery';
  import {
    createDeferredRegionDisplayInputs,
    withIocRegionCandidates,
  } from '$lib/ioc-region-preview';
  import {
    createKeyOfficeGateway,
    createKeyOfficePriorityGateway,
  } from '../../fixtures/key-office-filter/gateway';
  import { sharedKeyOfficeFilters } from '$lib/key-office-shared';
  import { zeroTotalPreviewGateway } from '../../fixtures/zero-total-gateway';
  import { partnerHealthUnionGateway } from '../../fixtures/organization-union/gateway';
  import { createHierarchyGateway } from '../../fixtures/hierarchy-gateway';
  import { createRejectionPreview } from '../../fixtures/rejection-details/gateway';
  import { createUnionPreview } from '../../fixtures/decision-opinion/union-gateway';
  import { createDecisionOpinionPreview } from '../../fixtures/decision-opinion/preview';
  import { iocSelectionGateway } from '../../fixtures/selection-gateway';
  import {
    pageExternalInputs,
    rejectionPreviewRowCount,
    rejectionPreviewDelay,
  } from '../../fixtures/preview-inputs';
  import { type L2PreviewOptions, createL2DataGateway, prepareCompositeKeyOfficePreview } from '../../fixtures/l2-preview';
  import { createDimensionOperatorPreview } from '../../fixtures/dimension-binding-operator';
  import { createCustomerSeriesPreview } from '../../fixtures/customer-series';
  import { createFilterBindingWhenPreview } from '../../fixtures/filter-binding-when';
  import { createVisibilityDemoInputs } from '$lib/visibility-inputs';
  import { createIocHeaderPreview } from '$lib/ioc-header-preview-inputs';
  import { createPlaygroundNavigation } from '$lib/playground-navigation';
  import PageDocument from '$lib/PageDocument.svelte';
  import { scopeDocumentToSections } from '$lib/section-scope';
  import {
    documentLayoutForm,
    documentUsesRuntimeBackToolbar,
    normalizeLocale,
  } from '@metriccanvas/page/internal';
  import {
    projectNavigationInputs,
    withOperationMapRegion,
    type DataGateway,
    type PageRepository,
  } from '@metriccanvas/engine';
  import { createRegionMapFixture } from '../../../../packages/embed/examples/ioc-region-map-fixture.mjs';
  import {
    RuntimeView,
    type DisplayInputsSource,
    type RuntimeNavigation,
    type RuntimeViewEvent,
  } from '@metriccanvas/engine/ui';
  import { preserveNavigationEntry } from '@metriccanvas/engine/ui/navigation';
  import { createPlaygroundPageReturn } from '$lib/page-return';
  import { aiSummary, dataGateway, headerSharedState, pageRepository } from '$lib/services';

  interface Props {
    pageId: string;
    repository?: PageRepository & { has: (id: string) => boolean };
    routeBase?: string;
  }

  const { pageId, repository = pageRepository, routeBase = '/pages' }: Props = $props();

  const sharedBindings = { 'key-office': 'key-office', region: 'region', mtime: 'mtime' };
  const framed = browser && window.self !== window.top;
  const headerPreview = createIocHeaderPreview();
  const visibilityDemo = createVisibilityDemoInputs();
  const returns = createPlaygroundPageReturn();
  let visibilityInstance = $state(0);
  let returnRevision = $state(0);

  const queryComparisonPreview = $derived(
    createQueryComparisonPreview(page.url.searchParams.get('state') ?? 'ready'),
  );
  const comparisonPreview = $derived(
    createPeriodComparisonPreview(page.url.searchParams.get('state') ?? 'ready'),
  );
  const activeDisplayInputs = $derived.by((): DisplayInputsSource | undefined => {
    switch (pageExternalInputs(pageId)) {
      case 'contract-region-map':
        return deferredRegionFacts?.source ?? regionMapPreview.displayInputs;
      case 'region-map-viewport':
      case 'l2-header-map':
        return regionMapPreview.displayInputs;
      case 'query-comparison':
        return queryComparisonPreview.displayInputs;
      case 'period-comparison':
      case 'l2-data':
        return comparisonPreview.displayInputs;
      case 'visibility':
      case 'l2-filters-controls':
      case 'l2-report':
        return visibilityDemo.source;
      case 'ioc-header':
        return headerPreview.displayInputs;
      default:
        return undefined;
    }
  });

  type PageLoadState =
    | { phase: 'loading' }
    | { phase: 'missing'; message: string }
    | { phase: 'ready'; document: unknown; dataGateway: DataGateway };

  let pageState = $state<PageLoadState>({ phase: 'loading' });
  let initialSearch = $state('');
  let pageRevisionId = $state<string | undefined>(undefined);
  let activeLocale = $state('zh-CN');
  let activeURL = '';
  let activeLoad: AbortController | undefined;
  onDestroy((): void => activeLoad?.abort());
  let scrolledHashKey = '';

  function scrollHashTarget(hashId: string): boolean {
    const target =
      Array.from(window.document.querySelectorAll<HTMLElement>('[data-section-id]')).find(
        (element): boolean => element.dataset.sectionId === hashId,
      ) ?? window.document.getElementById(hashId);
    if (!target) {
      return false;
    }
    target.scrollIntoView({ block: 'start' });
    return true;
  }

  $effect((): (() => void) | undefined => {
    if (!browser || pageState.phase !== 'ready') {
      return undefined;
    }
    const hash = location.hash;
    if (hash.length <= 1) {
      return undefined;
    }
    const key = `${pageId}:${hash}`;
    if (scrolledHashKey === key) {
      return undefined;
    }
    const hashId = decodeURIComponent(hash.slice(1));
    if (scrollHashTarget(hashId)) {
      scrolledHashKey = key;
      return undefined;
    }
    const observer = new MutationObserver((): void => {
      if (!scrollHashTarget(hashId)) {
        return;
      }
      scrolledHashKey = key;
      observer.disconnect();
    });
    observer.observe(window.document.body, { childList: true, subtree: true });
    return (): void => observer.disconnect();
  });

  const regionMapPreview = $derived(
    createRegionMapFixture(withOperationMapRegion, {
      initialSearch,
      baseGateway: pageExternalInputs(pageId) === 'contract-region-map' ? dataGateway : undefined,
    }),
  );
  const deferredRegionFacts = $derived(
    pageExternalInputs(pageId) === 'contract-region-map' &&
      page.url.searchParams.get('state') === 'fact-pending'
      ? createDeferredRegionDisplayInputs(regionMapPreview.displayInputs as DisplayInputsSource)
      : undefined,
  );
  const hasRegionMap = $derived(
    ['region-map-viewport', 'contract-region-map', 'l2-header-map'].includes(
      pageExternalInputs(pageId) ?? '',
    ),
  );
  const layoutForm = $derived(
    pageState.phase === 'ready' ? documentLayoutForm(pageState.document) : 'report',
  );
  const compactRuntimeToolbar = $derived(
    pageState.phase === 'ready' && documentUsesRuntimeBackToolbar(pageState.document),
  );
  const returnHref = $derived.by((): string | undefined => {
    returnRevision;
    page.url.href;
    return returns.current()?.sourceHref;
  });

  const navigation: RuntimeNavigation = $derived({
    ...createPlaygroundNavigation(repository, {
      baseURL: (): string => location.href,
      visit: (href, replace): Promise<void> => goto(href, { replaceState: replace }),
      returns,
      onReturnChange: (): number => returnRevision++,
      rememberSource: true,
      routeBase,
    }),
    replaceSearch(search): void {
      const url = new URL(location.href);
      url.search = search;
      activeURL = url.href;
      preserveNavigationEntry((): void => replaceState(url, page.state));
    },
  });

  const PLAYGROUND_VIEWER_PARAMS = [
    'revision',
    'state',
    'supplementKey',
    'sourceFailure',
    'rowFailure',
    'recoveryState',
    'mapLabels',
    'locale',
    'tips',
    'section',
  ] as const;
  let activeLoadKey = '';

  $effect((): void => {
    const id = pageId;
    const url = new URL(page.url.href);
    const address = new URL(location.href);
    if (address.pathname === url.pathname) {
      url.search = address.search;
    }
    if (url.href === activeURL) {
      return;
    }
    activeURL = url.href;
    initialSearch = url.searchParams.toString();
    pageRevisionId = url.searchParams.get('revision') ?? undefined;
    activeLocale = normalizeLocale(url.searchParams.get('locale') ?? undefined);
    const loadKey = JSON.stringify([
      id,
      ...PLAYGROUND_VIEWER_PARAMS.map((key): string[] => url.searchParams.getAll(key)),
    ]);
    if (loadKey === activeLoadKey) {
      return;
    }
    activeLoadKey = loadKey;
    void loadPage(id);
  });

  function periodQueryGateway(
    input: ReturnType<typeof pageExternalInputs>,
    state: string,
  ): DataGateway | undefined {
    if (input === 'async-preparation') {
      return createAsyncPreparationPreview(state).dataGateway;
    }
    if (input === 'finalization') {
      return createFinalizationPreview(state).dataGateway;
    }
    if (input === 'dimension-operator') {
      return createDimensionOperatorPreview(state).dataGateway;
    }
    if (input === 'customer-series') {
      return createCustomerSeriesPreview(state).dataGateway;
    }
    if (input === 'binding-when') {
      return createFilterBindingWhenPreview(state).dataGateway;
    }
    if (input === 'period-aggregation') {
      return createPeriodAggregationPreview(state).dataGateway;
    }
    return undefined;
  }

  function regionQueryGateway(input: ReturnType<typeof pageExternalInputs>): DataGateway | undefined {
    if (input === 'region-map-viewport' || input === 'contract-region-map') {
      return regionMapPreview.dataGateway;
    }
    if (input === 'region-url') {
      return createRegionURLGateway();
    }
    if (input === 'ioc-region' || input === 'ioc-region-dept') {
      return withIocRegionCandidates(dataGateway, input === 'ioc-region');
    }
    return undefined;
  }

  const manualCandidatePreview = $derived(
    ['full-query-candidates', 'l2-table-search'].includes(pageExternalInputs(pageId) ?? '') &&
      page.url.searchParams.get('state') === 'progressive-candidates',
  );
  let httpCandidatePreview: ReturnType<typeof createHttpCandidatePreview> | undefined;

  function fullQueryCandidatesGateway(state: string): DataGateway {
    if (!manualCandidatePreview) {
      return createFullQueryCandidatesPreview(state).dataGateway;
    }
    httpCandidatePreview = createHttpCandidatePreview(
      pageExternalInputs(pageId) === 'l2-table-search' ? 'tccq' : undefined,
    );
    return httpCandidatePreview.dataGateway;
  }

  function releaseCandidateBatch(event: KeyboardEvent): void {
    if (!event.altKey || event.key !== 'Enter') {
      return;
    }
    if (deferredRegionFacts) {
      event.preventDefault();
      deferredRegionFacts.release();
      return;
    }
    if (!manualCandidatePreview) {
      return;
    }
    event.preventDefault();
    void httpCandidatePreview?.release().catch((): void => {});
  }

  function queryTableGateway(input: ReturnType<typeof pageExternalInputs>): DataGateway | undefined {
    if (input === 'metric-definition-tip') {
      return page.url.searchParams.get('tips') === 'off'
        ? dataGateway
        : createMetricDefinitionPreview(page.url.origin);
    }
    if (input === 'independent-requests') {
      return createIndependentRequestsPreview().dataGateway;
    }
    if (input === 'child-keyless') {
      return createKeylessChildPreview().dataGateway;
    }
    const state = page.url.searchParams.get('state') ?? 'ready';
    if (input === 'report-monthly') {
      return createMonthlyReportPreview();
    }
    const period = periodQueryGateway(input, state);
    if (period) {
      return period;
    }
    if (input === 'header-controls') {
      return createIocHeaderControlsPreview().dataGateway;
    }
    if (input === 'source-candidates') {
      return createSourceCandidatesPreview(state).dataGateway;
    }
    if (input === 'global-benchmark') {
      return createGlobalBenchmarkPreview(state).dataGateway;
    }
    const regional = regionQueryGateway(input);
    if (regional) {
      return regional;
    }
    if (input === 'row-cache') {
      return createRowCachePreview().dataGateway;
    }
    if (input === 'full-query-candidates') {
      return fullQueryCandidatesGateway(state);
    }
    return combinationTableGateway(input);
  }

  function combinationTableGateway(
    input: ReturnType<typeof pageExternalInputs>,
  ): DataGateway | undefined {
    if (input === 'golden-l1') {
      return createGoldenL1Preview().dataGateway;
    }
    if (input === 'execution-efficiency-tabs') {
      return createExecutionEfficiencyTabPreview();
    }
    if (input === 'contract-search') {
      return createContractPreviewGateway();
    }
    if (input === 'query-join') {
      return createPagedJoinPreview(
        80,
        page.url.searchParams.get('supplementKey') ?? 'ready',
        page.url.searchParams.get('nulls') ?? 'none',
      ).dataGateway;
    }
    return undefined;
  }

  function l2GatewayOptions(state: string): L2PreviewOptions {
    const params = page.url.searchParams;
    return {
      baseGateway: dataGateway,
      state,
      origin: page.url.origin,
      tipsOff: params.get('tips') === 'off',
      recoveryState: params.get('recoveryState') ?? 'mixed',
      supplementKey: params.get('supplementKey') ?? 'ready',
      nulls: params.get('nulls') ?? 'none',
      sourceFailure: params.get('sourceFailure'),
      rowFailure: params.get('rowFailure'),
      sourceTimeout: params.get('sourceTimeout') === 'true',
      regionMapGateway: regionMapPreview.dataGateway,
      fullQueryCandidatesGateway: manualCandidatePreview
        ? fullQueryCandidatesGateway(state)
        : undefined,
      comparisonGateway: comparisonPreview.dataGateway,
      queryComparisonGateway: queryComparisonPreview.dataGateway,
    };
  }

  function legacyPreviewGateway(
    kind: ReturnType<typeof pageExternalInputs>,
    id: string,
  ): DataGateway {
    const params = page.url.searchParams;
    switch (kind) {
      case 'key-office':
        return createKeyOfficeGateway();
      case 'key-office-priority':
        return createKeyOfficePriorityGateway();
      case 'table-recovery':
        return createTableRecoveryPreview(params.get('recoveryState') ?? 'mixed').dataGateway;
      case 'record-join':
        return createRejectionPreview({
          rows: rejectionPreviewRowCount(id),
          delayMs: rejectionPreviewDelay(id, params),
          failure: params.get('sourceFailure') === 'true',
        }).dataGateway;
      case 'paged-union':
        return createUnionPreview({
          failMember: params.get('sourceFailure') === 'commercial' ? 'commercial' : undefined,
          rowFailure: params.get('rowFailure'),
        }).dataGateway;
      case 'decision-opinion':
        return createDecisionOpinionPreview({ failMember: params.get('sourceFailure') }).dataGateway;
      case 'selection':
        return iocSelectionGateway;
      case 'ioc-header':
        return headerPreview.dataGateway;
      case 'hierarchy':
        return createHierarchyGateway();
      default:
        return dataGateway;
    }
  }

  function previewDataGateway(id: string): DataGateway {
    const kind = pageExternalInputs(id);
    const state = page.url.searchParams.get('state') ?? 'ready';
    return (
      createL2DataGateway(l2GatewayOptions(state), kind) ??
      queryTableGateway(kind) ??
      legacyPreviewGateway(kind, id)
    );
  }

  function recordSharedFilters(event: RuntimeViewEvent): void {
    if (event.type === 'filter-change' && hasRegionMap) {
      regionMapPreview.setSelection(event.search, event.filterRevision);
    }
    const kind = pageExternalInputs(pageId) ?? '';
    if (['dimension-operator', 'l2-filters-controls'].includes(kind)) {
      window.dispatchEvent(
        new CustomEvent('metriccanvas:dimension-operator-runtime', { detail: event }),
      );
    }
    if (['customer-series', 'l2-header-map'].includes(kind)) {
      window.dispatchEvent(
        new CustomEvent('metriccanvas:customer-series-runtime', { detail: event }),
      );
    }
    if (
      event.type !== 'filter-change' ||
      pageState.phase !== 'ready' ||
      !['key-office', 'key-office-priority', 'l2-key-office', 'l2-navigation-target'].includes(kind)
    ) {
      return;
    }
    sharedKeyOfficeFilters.recordSearch(
      projectNavigationInputs(pageState.document),
      event.search,
      sharedBindings,
    );
  }

  async function loadPage(id: string): Promise<void> {
    const previous = activeLoad;
    const current = new AbortController();
    activeLoad = current;
    previous?.abort();
    const { signal } = current;
    if (signal.aborted) {
      return;
    }
    pageState = { phase: 'loading' };
    try {
      // 静态模块加载不能取消。切页或卸载后不再准备候选值，也不写入共享筛选。
      const source = await repository.load(id);
      if (signal.aborted) {
        return;
      }
      const rawDocument = await prepareCompositeKeyOfficePreview(
        source,
        page.url.searchParams.get('state') ?? 'ready',
        signal,
        pageExternalInputs(id),
      );
      if (signal.aborted) {
        return;
      }
      const document = scopeDocumentToSections(rawDocument, page.url.searchParams.get('section'));
      if (
        ['key-office', 'key-office-priority', 'l2-key-office', 'l2-navigation-target'].includes(
          pageExternalInputs(id) ?? '',
        )
      ) {
        const inputs = projectNavigationInputs(document);
        initialSearch = sharedKeyOfficeFilters.initialSearch(inputs, initialSearch, sharedBindings);
        sharedKeyOfficeFilters.recordSearch(inputs, initialSearch, sharedBindings);
      }
      pageState = {
        phase: 'ready',
        document,
        dataGateway: zeroTotalPreviewGateway(id, previewDataGateway(id)),
      };
      if (pageExternalInputs(id) === 'period-comparison') {
        pageState.dataGateway = comparisonPreview.dataGateway;
      }
      if (pageExternalInputs(id) === 'query-comparison') {
        pageState.dataGateway = queryComparisonPreview.dataGateway;
      }
      pageState.dataGateway = partnerHealthUnionGateway(
        id,
        pageState.dataGateway,
        page.url.searchParams.get('state') ?? 'ready',
      );
    } catch (cause) {
      if (signal.aborted) {
        return;
      }
      pageState = {
        phase: 'missing',
        message: cause instanceof Error ? cause.message : String(cause),
      };
    }
  }
</script>

<svelte:window onkeydown={releaseCandidateBatch} />

{#if pageState.phase === 'ready' && !framed}
  <PageDocument {pageId} document={pageState.document} locale={activeLocale} onlocale={(next): void => { activeLocale = normalizeLocale(next); }} />
{/if}

<div class="page-frame" class:frame-dashboard={layoutForm === 'dashboard'}>
  {#if returnHref && !compactRuntimeToolbar}
    <nav class="page-breadcrumb" aria-label="页面回退">
      <a href={returnHref}>返回</a>
    </nav>
  {/if}

  {#if pageState.phase === 'loading'}
    <div aria-busy="true" style="padding:24px">
      <span class="skeleton" aria-hidden="true" style="display:block;width:68%;height:12px;border-radius:4px;background:#e4e4e7"></span>
    </div>
  {:else if pageState.phase === 'missing'}
    <div class="error-page">
      <h1>页面加载失败</h1>
      <p>{pageState.message}</p>
    </div>
  {:else}
    {#if ['visibility', 'l2-filters-controls', 'l2-report'].includes(pageExternalInputs(pageId) ?? '')}
      <div data-sim-facts aria-label="Sim事实控制">
        <strong>Sim 事实输入</strong>
        <button onclick={(): void => visibilityDemo.publish('allow')}>允许</button>
        <button onclick={(): void => visibilityDemo.publish('deny')}>拒绝</button>
        <button onclick={(): void => visibilityDemo.publish('pending')}>等待</button>
        <button onclick={(): void => visibilityDemo.publish('error')}>输入错误</button>
        <button onclick={(): void => visibilityDemo.publish('revision')}>更新权限修订号</button>
        <button onclick={(): number => visibilityInstance++}>重新初始化</button>
      </div>
    {/if}
    {#if manualCandidatePreview}
      <p class="candidate-preview-instructions">合成 DQE · 打开「区域」列筛选，在 Network 查看 <code>execute</code>，按 <kbd>Alt</kbd> + <kbd>Enter</kbd> 放行第二批。</p>
    {/if}
    {#key visibilityInstance}
      <RuntimeView
        displayInputs={activeDisplayInputs}
        displayDictionaries={hasRegionMap ? regionMapPreview.displayDictionaries : undefined}
        document={pageState.document}
        dataGateway={pageState.dataGateway}
        regionMap={hasRegionMap ? regionMapPreview.regionMap : undefined}
        {aiSummary}
        {headerSharedState}
        onevent={recordSharedFilters}
        {initialSearch}
        {navigation}
        {pageRevisionId}
        locale={activeLocale}
      />
    {/key}
  {/if}
</div>

<style>
  .page-frame {
    max-width: 1440px;
    box-sizing: content-box;
    padding: 24px;
    margin: 0 auto;
  }
  .page-frame.frame-dashboard {
    width: 100%;
    max-width: none;
    padding: 0;
    margin: 0;
  }
  .candidate-preview-instructions {
    margin: 0;
    padding: 10px 24px;
    font-size: 13px;
  }
  .error-page h1 {
    font-size: 20px;
  }
  .page-breadcrumb {
    margin: 0 0 12px;
  }
  .page-breadcrumb a {
    color: #08359e;
    font-size: 13px;
    text-decoration: none;
  }
  .page-breadcrumb a:hover {
    text-decoration: underline;
  }
</style>
