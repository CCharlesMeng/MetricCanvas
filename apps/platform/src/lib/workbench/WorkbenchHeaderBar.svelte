<script lang="ts">
  import { Input, Select, Tag } from '@metriccanvas/ui';
  import PrimaryAction from '../PrimaryAction.svelte';
  import ReadingHeader from '../ReadingHeader.svelte';
  import ToolAction from '../ToolAction.svelte';
  import type { AuthoringSnapshot, DraftRef } from './session/authoring-coordinator';
  import type { CanvasAuthoringDraft } from './editing/document-edit';
  import type { WorkbenchPageViewModel } from './transient-page';
  import { readMetaTitle } from './workbench-store.svelte';

  const {
    previewOpen,
    previewRef,
    savedPreviewTitle,
    savedPreviewNumber,
    savedPreviewStatus,
    displayTitle,
    authoring,
    currentDraft,
    hasCurrentDocument,
    pageModel,
    titleIsBound,
    replaceBoundTitle,
    savePending,
    saveBlocked,
    loading,
    settingsOpen,
    chatCollapsed = false,
    inspectorCollapsed = true,
    autoSavedLabel = '',
    publishDisabled = true,
    publishTooltip = '发布页面',
    diagnostics,
    onExitPreview,
    onChangePreviewSource,
    onNavigateBack,
    onSavePageTitle,
    onReplaceBoundTitle,
    onTogglePreview,
    onToggleChatPanel,
    onToggleInspectorPanel,
    onUndo,
    onRedo,
    onOpenSettings,
    onSaveRevision,
    onPublish,
  }: {
    previewOpen: boolean;
    previewRef: DraftRef | null;
    savedPreviewTitle: string;
    savedPreviewNumber?: number;
    savedPreviewStatus?: '草稿' | '已发布' | '状态待核实';
    displayTitle: string;
    authoring: AuthoringSnapshot;
    currentDraft: CanvasAuthoringDraft | null;
    hasCurrentDocument: boolean;
    pageModel: WorkbenchPageViewModel | null;
    titleIsBound: boolean;
    replaceBoundTitle: boolean;
    savePending: boolean;
    saveBlocked: boolean;
    loading: boolean;
    settingsOpen: boolean;
    chatCollapsed?: boolean;
    inspectorCollapsed?: boolean;
    autoSavedLabel?: string;
    publishDisabled?: boolean;
    publishTooltip?: string;
    diagnostics?: import('svelte').Snippet;
    onExitPreview: () => void;
    onChangePreviewSource: (value: string) => void;
    onNavigateBack: () => void;
    onSavePageTitle: (value: string) => void;
    onReplaceBoundTitle: () => void;
    onTogglePreview: () => void;
    onToggleChatPanel?: () => void;
    onToggleInspectorPanel?: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onOpenSettings: () => void;
    onSaveRevision: () => void;
    onPublish?: () => void;
  } = $props();
</script>

{#if previewOpen}
  <div class="reading-toolbar">
    <ReadingHeader
      title={previewRef ? savedPreviewTitle || previewRef.pageId : displayTitle}
      revision={previewRef ? savedPreviewNumber : undefined}
      status={previewRef ? savedPreviewStatus : undefined}
      source={previewRef ? '已保存内容' : '工作副本'}
      backLabel="继续编辑"
      onback={onExitPreview}
    >
      {#if authoring.ref && (authoring.dirty || previewRef)}
        <Select
          label="预览内容"
          value={previewRef ? 'saved' : 'working'}
          options={[
            { value: 'working', label: '工作副本' },
            { value: 'saved', label: '已保存内容' },
          ]}
          onchange={onChangePreviewSource}
        />
      {/if}
      {@render diagnostics?.()}
    </ReadingHeader>
  </div>
{:else}
  <div class="docbar" data-testid="workbench-contextbar" data-contract-critical>
    <div class="l">
      <ToolAction icon="back" iconOnly ariaLabel="返回页面管理" onclick={onNavigateBack} />
      {#if currentDraft && !previewOpen}
        <div class="page-title-editor">
          <Input
            label="页面标题"
            value={readMetaTitle(currentDraft)}
            placeholder={displayTitle}
            disabled={savePending || loading || (titleIsBound && !replaceBoundTitle)}
            oncommit={onSavePageTitle}
          />
          {#if titleIsBound && !replaceBoundTitle}
            <ToolAction onclick={onReplaceBoundTitle}>改为固定标题</ToolAction>
          {/if}
        </div>
      {:else}
        <strong class="canvas-title">{displayTitle}</strong>
      {/if}
      {#if pageModel && !previewOpen}
        <span data-testid="workbench-save-status">
          <Tag type={pageModel.transient || authoring.dirty ? 'warning' : 'info'}>
            {#if pageModel.transient}临时预览{:else if authoring.dirty}未保存{:else}已保存{/if}
          </Tag>
        </span>
        {#if autoSavedLabel && !authoring.dirty}
          <span class="auto-save-hint" data-testid="workbench-autosave-hint" aria-live="polite">
            {autoSavedLabel}
          </span>
        {/if}
        {#if pageModel.adHocFormulas.length > 0}
          <!-- 临时指标与已定义指标视觉可区分(ADR-0036、#67):文档含现场
               生成的 formula 口径时,结果区常驻警示徽标。 -->
          <span title={pageModel.adHocFormulas.join('；')}>
            <Tag type="warning">临时指标 ×{pageModel.adHocFormulas.length}</Tag>
          </span>
        {/if}
      {:else if !pageModel}
        <Tag type="info">尚无页面文档</Tag>
      {/if}
    </div>
    <div class="r" data-testid="document-actions">
      {@render diagnostics?.()}
      {#if onToggleChatPanel}
        <ToolAction
          icon="panel-left"
          iconOnly
          active={!chatCollapsed}
          pressed={!chatCollapsed}
          ariaLabel={chatCollapsed ? '展开对话栏' : '收起对话栏'}
          onclick={onToggleChatPanel}
        />
      {/if}
      {#if onToggleInspectorPanel}
        <ToolAction
          icon="panel-right"
          iconOnly
          active={!inspectorCollapsed}
          pressed={!inspectorCollapsed}
          ariaLabel={inspectorCollapsed ? '展开配置栏' : '收起配置栏'}
          onclick={onToggleInspectorPanel}
        />
      {/if}
      <span class="toolbar-sep" aria-hidden="true"></span>
      <ToolAction
        icon="undo"
        iconOnly
        ariaLabel="撤销上一步"
        disabled={!authoring.sync?.canUndo || loading || savePending || previewOpen}
        onclick={onUndo}
      />
      <ToolAction
        icon="redo"
        iconOnly
        ariaLabel="重做下一步"
        disabled={!authoring.sync?.canRedo || loading || savePending || previewOpen}
        onclick={onRedo}
      />
      <ToolAction
        icon="eye"
        disabled={!hasCurrentDocument}
        ariaLabel="预览当前页面"
        onclick={onTogglePreview}
      >
        预览
      </ToolAction>
      <ToolAction
        icon="more"
        expanded={settingsOpen}
        ariaLabel="更多"
        title="页面设置与更多"
        onclick={onOpenSettings}
      >
        更多
      </ToolAction>
      {#if pageModel}
        <PrimaryAction
          disabled={saveBlocked || !authoring.dirty || authoring.sync?.phase === 'saving'}
          onclick={onSaveRevision}
        >
          {#if (authoring.sync ? authoring.sync.phase === 'saving' : savePending)}保存中…{:else}保存草稿{/if}
        </PrimaryAction>
        {#if onPublish}
          <ToolAction
            icon="upload"
            disabled={publishDisabled}
            title={publishTooltip}
            ariaLabel="发布"
            onclick={onPublish}
          >
            发布
          </ToolAction>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .reading-toolbar {
    grid-column: 1 / -1;
    grid-row: 1;
    min-width: 0;
  }
  .docbar {
    grid-column: 1 / -1;
    grid-row: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: var(--contextbar-h);
    height: auto;
    flex-wrap: wrap;
    padding-block: 8px;
    min-width: 0;
    padding: 10px 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  .docbar .l,
  .docbar .r {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .docbar .r {
    flex: 0 1 auto;
    flex-wrap: wrap;
    margin-left: auto;
    gap: 8px;
  }
  .docbar .l {
    flex: 1 1 260px;
    flex-wrap: wrap;
  }
  .page-title-editor {
    min-width: 120px;
    max-width: 320px;
    flex: 1;
  }
  .canvas-title {
    flex: none;
    color: var(--text);
    font-size: 14px;
    font-weight: 500;
  }
  .toolbar-sep {
    width: 1px;
    height: 16px;
    background: var(--border);
    flex: none;
  }
  .auto-save-hint {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
    white-space: nowrap;
  }
</style>
