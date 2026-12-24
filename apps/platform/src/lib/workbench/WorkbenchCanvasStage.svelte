<script lang="ts">
  import { Alert } from '@metriccanvas/ui';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { MetricCanvas, type AuthoringIntent } from '@metriccanvas/metric-canvas';
  import type { PageDocument } from '@metriccanvas/page';
  import type { PlatformServices } from '../integration/services';
  import type { PageRevision } from '../page-assets/contract';
  import RevisionPreview from '../RevisionPreview.svelte';
  import type { DraftRef } from './session/authoring-coordinator';
  import type { createAuthoringPublication } from './publishing/authoring-publication';
  import { installCanvasScrollGuard } from './canvas-scroll-guard';
  import type { CanvasAuthoringDraft, ComponentLocator } from './editing/document-edit';
  import InlineParameterReview from './publishing/InlineParameterReview.svelte';
  import type { createInlineParameterPublication } from './publishing/inline-parameter-publication';
  import PublicationReview from './publishing/PublicationReview.svelte';
  import type { ParameterInstanceViewState } from './workbench-store.svelte';

  const {
    active,
    previewOpen,
    previewRef,
    parameterReviewOpen,
    parameterReview,
    publicationOpen,
    publication,
    currentDocument,
    currentDraft,
    selectedComponent,
    savePending,
    loading,
    hasCloudAgent,
    allowDelete = true,
    instanceState,
    dataInspector,
    dataGateway,
    runtime,
    aiSummary,
    displayInputs,
    readSavedPreview,
    onCloseParameterInstance,
    onAuthoringIntent,
  }: {
    active: boolean;
    previewOpen: boolean;
    previewRef: DraftRef | null;
    parameterReviewOpen: boolean;
    parameterReview: ReturnType<typeof createInlineParameterPublication> | null;
    publicationOpen: boolean;
    publication: ReturnType<typeof createAuthoringPublication> | null;
    currentDocument: CanvasAuthoringDraft['pageDocument'] | null;
    currentDraft: CanvasAuthoringDraft | null;
    selectedComponent: ComponentLocator | null;
    savePending: boolean;
    loading: boolean;
    hasCloudAgent: boolean;
    allowDelete?: boolean;
    instanceState: ParameterInstanceViewState;
    dataInspector?: import('@metriccanvas/engine').DataInspector;
    dataGateway: PlatformServices['workbenchGateway'];
    runtime?: PlatformServices['runtime'];
    aiSummary: PlatformServices['aiSummary'];
    displayInputs: PlatformServices['displayInputs'];
    readSavedPreview: (
      pageId: string,
      revisionId: string,
      signal?: AbortSignal,
    ) => Promise<PageRevision>;
    onCloseParameterInstance: () => void;
    onAuthoringIntent: (intent: AuthoringIntent) => void;
  } = $props();

  const isDashboardPreview = $derived(previewOpen && currentDocument?.layout === 'dashboard');
  let pageScrollEl = $state<HTMLElement | null>(null);
  $effect((): (() => void) | undefined => {
    if (!pageScrollEl) {
      return undefined;
    }
    return installCanvasScrollGuard(pageScrollEl);
  });
</script>

<div bind:this={pageScrollEl} class="page-scroll" class:reading={previewOpen} class:dashboard-layout={isDashboardPreview}>
  {#if parameterReviewOpen && parameterReview && active}
    <InlineParameterReview publication={parameterReview} {dataGateway} {aiSummary} {runtime} />
  {:else if publicationOpen && publication && active}
    <PublicationReview {publication} {aiSummary} {runtime} />
  {:else if previewOpen && previewRef && active}
    <RevisionPreview
      {dataInspector}
      pageId={previewRef.pageId}
      revisionId={previewRef.revisionId}
      readRevision={readSavedPreview}
    />
  {:else if !previewOpen && active && (instanceState.document || instanceState.loading || instanceState.error)}
    <div aria-label="参数化页面临时运行">
      <p>
        临时运行，不修改或保存当前页面。
        <button onclick={onCloseParameterInstance}>关闭运行预览</button>
      </p>
      {#if instanceState.error}
        <Alert type="error" compact role="alert">{instanceState.error}</Alert>
      {:else if instanceState.loading}
        <p role="status">正在读取运行产物…</p>
      {:else if instanceState.document}
        <RuntimeView
          {dataInspector}
          {aiSummary}
          {displayInputs}
          displayDictionaries={runtime?.displayDictionaries}
          regionMap={runtime?.regionMap}
          hostCanExport={runtime?.hostCanExport}
          exportHandler={runtime?.exportHandler}
          onAuthRequired={runtime?.onAuthRequired}
          locale={runtime?.locale}
          filterEditing={runtime?.filterEditing}
          document={instanceState.document}
          {dataGateway}
        />
      {/if}
    </div>
  {:else if currentDocument && active}
    <MetricCanvas
      {dataInspector}
      aiSummary={previewOpen ? aiSummary : undefined}
      {displayInputs}
      displayDictionaries={runtime?.displayDictionaries}
      regionMap={runtime?.regionMap}
      hostCanExport={runtime?.hostCanExport}
      exportHandler={runtime?.exportHandler}
      onAuthRequired={runtime?.onAuthRequired}
      locale={runtime?.locale}
      filterEditing={runtime?.filterEditing}
      document={currentDocument}
      {dataGateway}
      enabled={!previewOpen && !savePending}
      selected={selectedComponent ?? undefined}
      draftSections={previewOpen ? undefined : currentDraft?.authoringSections}
      inlineControls={false}
      {allowDelete}
      onintent={onAuthoringIntent}
    />
  {:else}
    <div class="empty">
      <h2>{#if loading}正在加载页面文档…{:else if hasCloudAgent}描述需求，开始创建页面{:else}从页面目录打开页面{/if}</h2>
      <p>
        {hasCloudAgent
          ? '在左侧对话中描述需求，生成后可在画布继续调整。'
          : '已保存页面可在这里调整组件与布局，并显式保存为新修订。'}
      </p>
    </div>
  {/if}
</div>

<style>
  .page-scroll {
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior-x: none;
  }
  .page-scroll :global(.metric-canvas),
  .page-scroll :global(.table-widget) {
    min-width: 0;
    max-width: 100%;
  }
  .page-scroll :global(.table-widget > .scroll) {
    min-width: 0;
    max-width: 100%;
    overscroll-behavior-x: contain;
    touch-action: pan-x pan-y;
  }
  .page-scroll.reading {
    padding: 24px;
  }
  .page-scroll.reading.dashboard-layout {
    padding: 0;
  }
  .empty {
    display: grid;
    place-content: center;
    min-height: 60cqh;
    text-align: center;
    color: #71717a;
  }
  .empty h2 {
    margin: 0 0 8px;
    font-size: 18px;
    color: #3f3f46;
  }
  .empty p {
    margin: 0;
    max-width: 42rem;
    font-size: 13px;
    line-height: 1.7;
  }
  @media (max-width: 700px) {
    .page-scroll.reading {
      padding: 16px;
    }
    .page-scroll.reading.dashboard-layout {
      padding: 0;
    }
  }
</style>
