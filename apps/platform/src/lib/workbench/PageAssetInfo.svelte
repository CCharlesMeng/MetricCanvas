<script lang="ts">
  import { onMount } from 'svelte';
  import PrimaryAction from '../PrimaryAction.svelte';
  import { Alert, Dialog, Tag } from '@metriccanvas/ui';
  import ToolAction from '../ToolAction.svelte';
  import { usePlatformServices } from '../integration/services';
  import type { AssetRef, DraftHistoryEntry, PageRevision } from '../page-assets/contract';
  import { formatAssetViewError } from '../page-assets/error-guidance';
  const {
    asset,
    disabled = false,
    removeDisabled = false,
    allowMutation = true,
    onaction,
  }: {
    asset: AssetRef;
    disabled?: boolean;
    removeDisabled?: boolean;
    allowMutation?: boolean;
    onaction: (action: 'remove' | 'restore', version?: number) => Promise<void>;
  } = $props();
  const { pageAssets } = usePlatformServices();
  const controller = new AbortController();
  let revision = $state<PageRevision | null>(null);
  let history = $state<DraftHistoryEntry[]>([]);
  let error = $state('');
  let historyError = $state('');
  let loading = $state(true);
  let historyLoading = $state(false);
  let historyLoaded = $state(false);
  let busy = $state(false);
  let confirmation = $state<'remove' | 'restore' | null>(null);
  let restoreVersion = $state(0);
  async function read(): Promise<void> {
    loading = true;
    error = '';
    try {
      const value = await pageAssets.read(asset, controller.signal);
      if (!controller.signal.aborted) {
        revision = value;
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = formatAssetViewError(cause, 'info-read');
      }
    } finally {
      if (!controller.signal.aborted) {
        loading = false;
      }
    }
  }
  async function readHistory(): Promise<void> {
    if (historyLoaded || historyLoading) {
      return;
    }
    historyLoading = true;
    historyError = '';
    try {
      const value = await pageAssets.history(asset, controller.signal);
      if (!controller.signal.aborted) {
        history = value;
        historyLoaded = true;
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        historyError = formatAssetViewError(cause, 'info-read');
      }
    } finally {
      if (!controller.signal.aborted) {
        historyLoading = false;
      }
    }
  }
  async function confirm(): Promise<void> {
    const action = confirmation;
    const blocked = action === 'remove' ? removeDisabled : disabled;
    if (blocked || busy || !action) {
      return;
    }
    busy = true;
    error = '';
    try {
      await onaction(action, restoreVersion);
      confirmation = null;
      if (action === 'restore' && !controller.signal.aborted) {
        historyLoaded = false;
        await read();
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = formatAssetViewError(cause, 'info-save');
      }
    } finally {
      busy = false;
    }
  }
  onMount((): (() => void) => {
    void read();
    return (): void => controller.abort();
  });
</script>
<section class="asset-info" aria-label="页面信息">
  <div class="heading"><h3>页面信息</h3><ToolAction icon="refresh" iconOnly ariaLabel="刷新页面信息" disabled={loading || busy} onclick={read}/></div>
  {#if error}<Alert type="error" compact role="alert">{error}</Alert>{/if}
  {#if loading}<p role="status">正在读取页面信息…</p>{:else if revision}
    <dl>
      <dt>当前版本</dt><dd>R{revision.revisionNumber}</dd>
      <dt>发布状态</dt>
      <dd><Tag
        type={revision.isDraft === false ? 'success' : 'info'}
      >{#if revision.isDraft === false}已发布{:else if revision.isDraft === true}草稿{:else}状态待核实{/if}</Tag></dd>
    </dl>
    <details class="tech-ids"><summary>技术标识</summary>
      <dl><dt>页面 ID</dt><dd><code>{asset.pageId}</code></dd><dt>资源 ID</dt><dd><code>{asset.resourceId}</code></dd></dl>
    </details>
    <details ontoggle={(event): void => {
        if (event.currentTarget.open) {
          void readHistory();
        }
      }}><summary>页面历史</summary>
      {#if historyLoading}<p role="status">正在读取历史…</p>{:else if historyError}<Alert type="error" compact role="alert">{historyError}</Alert><ToolAction onclick={readHistory}>重试</ToolAction>
      {:else if historyLoaded && !history.length}
        <p>暂无草稿历史。</p>
      {:else}
        {#each history as item(item.historyId)}
          <div class="history-row">
            <span>R{item.draftVersion} · {item.comment || item.description || '无备注'}</span>
            {#if allowMutation}<ToolAction
              disabled={disabled || busy}
              onclick={(): void => {
                restoreVersion = item.draftVersion;
                confirmation = 'restore';
              }}
            >回退草稿</ToolAction>{/if}
          </div>
        {/each}
      {/if}
      <p class="hint">回退会将该历史版本载入为当前草稿。</p>
    </details>
    {#if allowMutation}<div class="remove"><ToolAction
        danger
        disabled={removeDisabled || busy}
        onclick={(): string => (confirmation = 'remove')}
      >删除当前记录</ToolAction>{#if removeDisabled}<span class="hint">页面正在加载，请稍候。</span>{/if}</div>{/if}
  {/if}
  <Dialog
    open={confirmation !== null}
    title={confirmation === 'remove' ? '删除当前记录' : '回退草稿'}
    onclose={(): void => {
      if (!busy) {
        confirmation = null;
      }
    }}
  >
    <p>{confirmation === 'remove'
          ? '确认删除当前页面记录？删除后将从页面目录移除，未保存的本地修改也会一并清除且不可恢复。'
          : `确认将当前草稿回退到版本 R${restoreVersion}？未保存的画布修改将被替换，请确认没有其他窗口正在编辑此页面。`}</p>
    {#snippet footer()}
      <ToolAction disabled={busy} onclick={(): null => (confirmation = null)}>取消</ToolAction>
      <PrimaryAction
        variant={confirmation === 'remove' ? 'danger' : 'primary'}
        disabled={(confirmation === 'remove' ? removeDisabled : disabled) || busy}
        onclick={confirm}
      >{busy ? '处理中…' : '确认'}</PrimaryAction>
    {/snippet}
  </Dialog>
</section>
<style>
  .asset-info { padding-top: 16px; border-top: 1px solid #f0f0f0; margin-top: 16px; font-size: 14px; color: #595959 }
  .heading { display: flex; align-items: center; justify-content: space-between }
  h3 { font-size: 14px; margin: 0; color: #191919 }
  dl { display: grid; grid-template-columns: 100px minmax(0,1fr); gap: 8px; margin: 12px 0 }
  dt { color: #808080 }
  dd { margin: 0; overflow-wrap: anywhere }
  details { padding: 12px 0; border-top: 1px solid #f0f0f0 }
  summary { cursor: pointer; color: #191919; font-weight: 500 }
  summary:focus-visible { outline: 2px solid #1476ff; outline-offset: 2px }
  .hint { font-size: 12px; color: #808080 }
  .history-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0 }
  .remove { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; border-top: 1px solid #f0f0f0; padding-top: 12px }
</style>
