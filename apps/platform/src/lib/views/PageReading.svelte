<script lang="ts">
  import { createDataInspector } from '@metriccanvas/engine';
  import DiagnosticAction from '../DiagnosticAction.svelte';
  import { onMount } from 'svelte';
  import { Alert } from '@metriccanvas/ui';
  import type { Page } from '@metriccanvas/page';
  import { createReadingRuntimeNavigation } from '../integration/reading-navigation';
  import { createHref } from '../integration/routes';
  import ReadingHeader from '../ReadingHeader.svelte';
  import ToolAction from '../ToolAction.svelte';
  import { parseRuntimePage, pageListEntry } from '../page-bridge';
  import { usePlatformServices } from '../integration/services';
  import type { PageRevision } from '../page-assets/contract';
  import { formatAssetViewError } from '../page-assets/error-guidance';
  import RevisionPreview from '../RevisionPreview.svelte';
  const services = usePlatformServices();
  let diagnosticSurface = $state.raw<HTMLElement>();
  const { pageAssets } = services;
  const { navigate } = services.navigation;
  const baseRuntimeNavigation = createReadingRuntimeNavigation(services);
  let inputSearch = $state('');
  const {
    pageId,
    resourceId,
    editable = true,
  }: { pageId: string; resourceId: string | null; editable?: boolean } = $props();
  const runtimeNavigation = $derived(
    editable ? baseRuntimeNavigation : { ...baseRuntimeNavigation, replaceSearch: undefined },
  );
  let revision = $state<PageRevision | null>(null);
  const dataInspector = $derived(
    revision && (services.runtime.canInspectData ?? (!services.embedded && editable)) === true
      ? createDataInspector()
      : undefined,
  );
  let loading = $state(true);
  let error = $state('');
  const controller = new AbortController();
  const parsed = $derived.by((): Page | null => {
    if (!revision) {
      return null;
    }
    const result = parseRuntimePage(revision.document);
    return result.ok ? result.page : null;
  });
  const resolvedPageId = $derived(revision?.pageId ?? pageId);
  const title = $derived(parsed ? pageListEntry(parsed).title : resolvedPageId);
  const isDashboard = $derived(parsed?.layout === 'dashboard');
  onMount((): (() => void) => {
    const stop = services.navigation.subscribe((url): void => {
      const query = new URLSearchParams(url.search);
      query.delete('resource');
      inputSearch = query.toString();
    });
    void load();
    return (): void => {
      stop();
      controller.abort();
    };
  });
  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      let target: { resourceId: string; pageId?: string };
      if (resourceId) {
        target = pageId ? { pageId, resourceId } : { resourceId };
      } else {
        target = await pageAssets.resolve(pageId, controller.signal);
      }
      const value = await pageAssets.read(target, controller.signal);
      if (!controller.signal.aborted) {
        revision = value;
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = formatAssetViewError(cause, 'reading');
      }
    } finally {
      if (!controller.signal.aborted) {
        loading = false;
      }
    }
  }

  const revisionStatus = $derived.by((): '草稿' | '已发布' | '状态待核实' | undefined => {
    if (!revision) {
      return undefined;
    }
    if (revision.isDraft === false) {
      return '已发布';
    }
    return revision.isDraft === true ? '草稿' : '状态待核实';
  });
</script>

<section class="reading">
  <ReadingHeader
    {title}
    source="已保存内容"
    revision={revision?.revisionNumber}
    status={revisionStatus}
    backLabel="返回页面管理"
    onback={(): Promise<boolean> => navigate(services.workSession.snapshot().directory)}
  >
    {#if revision && dataInspector}
      <DiagnosticAction
        surface={diagnosticSurface}
        reader={dataInspector}
        register={services.runtime.onDataInspector}
        locale={services.runtime.locale}
      />
    {/if}
    {#if revision && editable}
      <a
        class="edit-link"
        aria-label="进入编辑"
        href={createHref(services.navigation.base, { resourceId: revision.resourceId })}
      >
        编辑
      </a>
    {/if}
  </ReadingHeader>
  <div bind:this={diagnosticSurface} class="reading-content" class:dashboard-layout={isDashboard}>
    {#if error}<Alert type="error" role="alert">{error}</Alert>{/if}
    {#if loading}<p role="status">正在读取页面…</p>{:else if revision}
      {@const currentRevision = revision}
      {#key currentRevision.revisionId}
        <RevisionPreview
          {dataInspector}
          initialSearch={inputSearch}
          navigation={runtimeNavigation}
          pageId={resolvedPageId}
          revisionId={currentRevision.revisionId}
          readRevision={async (): Promise<PageRevision> => currentRevision}
        />
      {/key}
    {:else}<ToolAction onclick={load}>重试</ToolAction>{/if}
  </div>
</section>

<style>
  .reading {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: #f5f5f5;
  }
  .reading-content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 24px;
  }
  .reading-content.dashboard-layout {
    padding: 0;
  }
  .edit-link {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    font-size: 14px;
    color: #1476ff;
    text-decoration: none;
  }
  .edit-link:hover {
    text-decoration: underline;
  }
  .edit-link:focus-visible {
    outline: 2px solid #1476ff;
    outline-offset: 2px;
  }
  @media (max-width: 700px) {
    .reading-content {
      padding: 16px;
    }
    .reading-content.dashboard-layout {
      padding: 0;
    }
  }
</style>
