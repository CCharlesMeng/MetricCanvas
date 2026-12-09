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
    stableSaveDelivery: StableSavePort['delivery'] | undefined;
    retainDimensionValues: boolean;
    onToggleRetainDimensionValues: (checked: boolean) => void;
    onRetrySync: () => void;
    savePending: boolean;
    saveBlocked: boolean;
    loading: boolean;
    historyOpen: boolean;
    onManagePageRecord: (action: 'remove' | 'restore', version?: number) => Promise<void>;
    listHistory: Parameters<typeof AuthoringHistory>[1]['list'];
    restoreRevision: Parameters<typeof AuthoringHistory>[1]['restore'];
  } = $props();
</script>

<Dialog {open} title="页面管理" onclose={onClose}>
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
        发布当前记录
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
        onchange={(event) => onToggleRetainDimensionValues(event.currentTarget.checked)}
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
        onaction={onManagePageRecord}
      />
    {/key}
  {/if}
  {#if historyOpen}
    {#key authoring.ref?.resourceId}
      <AuthoringHistory list={listHistory} restore={restoreRevision} />
    {/key}
  {/if}
  {#snippet footer()}
    <ToolAction onclick={onClose}>关闭</ToolAction>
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
</style>
