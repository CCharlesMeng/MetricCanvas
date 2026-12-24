<script lang="ts">
  import { Dialog } from '@metriccanvas/ui';
  import ToolAction from '../ToolAction.svelte';
  import type { AuthoringPort, AuthoringSnapshot } from './session/authoring-coordinator';
  import type { StableSavePort } from './session/authoring-sync';
  import AuthoringHistory from './session/AuthoringHistory.svelte';
  import PageAssetInfo from './PageAssetInfo.svelte';
  import type { WorkbenchPageViewModel } from './transient-page';

  let {
    open,
    onClose,
    onNewPage,
    hasParameterReview,
    onToggleParameterReview,
    hasCloudAgent,
    onCloudPublish,
    publicationAvailable,
    onTogglePublication,
    onDirectPublish,
    hasAssetsPort,
    hasHistoryCapability = false,
    onToggleHistory,
    authoring,
    pageModel,
    stableSaveDelivery,
    retainDimensionValues = $bindable(true),
    onToggleRetainDimensionValues,
    onRetrySync,
    savePending,
    saveBlocked,
    loading,
    historyOpen,
    hasCurrentDocument = false,
    onOpenMetadata,
    onManagePageRecord,
    listHistory,
    restoreRevision,
  }: {
    open: boolean;
    onClose: () => void;
    onNewPage: () => void;
    hasParameterReview: boolean;
    onToggleParameterReview: () => void;
    hasCloudAgent: boolean;
    onCloudPublish: () => void;
    publicationAvailable: boolean;
    onTogglePublication: () => void;
    onDirectPublish: () => void;
    hasAssetsPort: boolean;
    hasHistoryCapability?: boolean;
    onToggleHistory: () => void;
    authoring: AuthoringSnapshot;
    pageModel: WorkbenchPageViewModel | null;
    stableSaveDelivery?: NonNullable<StableSavePort['delivery']>;
    retainDimensionValues: boolean;
    onToggleRetainDimensionValues: (checked: boolean) => void;
    onRetrySync: () => void;
    savePending: boolean;
    saveBlocked: boolean;
    loading: boolean;
    historyOpen: boolean;
    hasCurrentDocument?: boolean;
    onOpenMetadata?: () => void;
    onManagePageRecord: (action: 'remove' | 'restore', version?: number) => Promise<void>;
    listHistory: Parameters<typeof AuthoringHistory>[1]['list'];
    restoreRevision: Parameters<typeof AuthoringHistory>[1]['restore'];
  } = $props();

  function resetEmbeddedPanels(): void {
    if (historyOpen) {
      onToggleHistory();
    }
  }

  function handleClose(): void {
    resetEmbeddedPanels();
    onClose();
  }

  function handleOpenMetadata(): void {
    resetEmbeddedPanels();
    onOpenMetadata?.();
  }
</script>

<Dialog {open} title="页面设置与更多" onclose={handleClose}>
  <h2 class="settings-heading">创作与发布</h2>
  <div class="settings-actions">
    <ToolAction onclick={onNewPage}>新建页面</ToolAction>
    {#if hasParameterReview}
      <ToolAction disabled={saveBlocked || authoring.dirty} onclick={onToggleParameterReview}>
        参数模板评审
      </ToolAction>
    {/if}
    {#if hasCloudAgent}
      <ToolAction disabled={saveBlocked} onclick={onCloudPublish}>发布页面</ToolAction>
    {:else if publicationAvailable}
      <ToolAction disabled={!authoring.ref || authoring.languageLocked} onclick={onTogglePublication}>
        发布评审
      </ToolAction>
    {:else}
      <ToolAction
        disabled={!authoring.ref || authoring.dirty || saveBlocked || authoring.sync?.phase === 'saving'}
        onclick={onDirectPublish}
      >
        发布页面
      </ToolAction>
    {/if}
    {#if !hasCloudAgent && !hasAssetsPort && hasHistoryCapability}
      <ToolAction disabled={!authoring.ref} onclick={onToggleHistory}>页面历史</ToolAction>
    {/if}
  </div>
  {#if pageModel}
    <p class="document-summary">
      {pageModel.components.length} 个组件 · {pageModel.dataSourceCount} 个页面数据源
    </p>
  {/if}
  {#if authoring.sync && stableSaveDelivery !== 'single'}
    <label class="stat">
      <input
        type="checkbox"
        bind:checked={retainDimensionValues}
        disabled={savePending}
        onchange={(event): void => onToggleRetainDimensionValues(event.currentTarget.checked)}
      />保存时保留维度取值
    </label>
    {#if authoring.sync.pending > 0}
      <ToolAction disabled={authoring.sync.phase === 'saving'} onclick={onRetrySync}>
        核实并重试同步
      </ToolAction>
    {/if}
  {/if}
  {#if hasAssetsPort && authoring.ref}
    {#key authoring.ref.revisionId}
      <PageAssetInfo
        asset={authoring.ref}
        allowMutation={!hasCloudAgent}
        disabled={authoring.dirty || saveBlocked || loading}
        removeDisabled={loading}
        onaction={onManagePageRecord}
      />
    {/key}
  {/if}
  {#if historyOpen}
    {#key authoring.ref?.resourceId}
      <AuthoringHistory list={listHistory} restore={restoreRevision} />
    {/key}
  {/if}
  {#if onOpenMetadata}
    <details class="dev-details">
      <summary>开发者选项</summary>
      <div class="dev-actions">
        <ToolAction
          icon="code"
          testId="metadata-json-entry"
          ariaLabel="查看元数据"
          disabled={!hasCurrentDocument}
          onclick={handleOpenMetadata}
        >
          查看页面元数据（JSON）
        </ToolAction>
      </div>
    </details>
  {/if}
  {#snippet footer()}
    <ToolAction onclick={handleClose}>关闭</ToolAction>
  {/snippet}
</Dialog>

<style>
  .settings-heading {
    font-size: 14px;
    font-weight: 600;
    margin: 0 0 12px;
    color: #191919;
  }
  .settings-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .document-summary {
    font-size: 12px;
    color: #808080;
    margin: 12px 0 0;
  }
  .stat {
    color: #71717a;
    font-size: 12px;
  }
  .dev-details {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid #f0f0f0;
    font-size: 13px;
    color: #595959;
  }
  .dev-details summary {
    cursor: pointer;
    color: #808080;
    font-size: 12px;
    user-select: none;
  }
  .dev-actions {
    margin-top: 8px;
  }
</style>
