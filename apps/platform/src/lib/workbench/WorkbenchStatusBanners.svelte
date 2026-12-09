<script lang="ts">
  import { Alert } from '@metriccanvas/ui';
  import type { AuthoringSnapshot, DraftRef } from './session/authoring-coordinator';
  import type { StableSavePort } from './session/authoring-sync';
  import type { createAuthoringLanguage, LanguageSnapshot } from './ai-bridge/authoring-language';
  import type { createAuthoringLanguageRecovery, LanguageRecoverySnapshot } from './ai-bridge/authoring-language-recovery';
  import type { WorkingAgentState } from './ai-bridge/working-copy-agent';
  import { buildWorkbenchNotices, type NoticeActionKind } from './workbench-notices';

  let {
    recoveryState,
    languageRecovery,
    languageState,
    language,
    cloudState,
    authoring,
    stableSaveDelivery,
    saveNotice,
    saveError,
    editError,
    manageHref,
    onCheckRecovery,
    onPreviewRecovery,
    onNoticeAction,
  }: {
    recoveryState: LanguageRecoverySnapshot | null;
    languageRecovery: ReturnType<typeof createAuthoringLanguageRecovery> | null;
    languageState: LanguageSnapshot | null;
    language: ReturnType<typeof createAuthoringLanguage> | null;
    cloudState: WorkingAgentState | null;
    authoring: AuthoringSnapshot;
    stableSaveDelivery?: StableSavePort['delivery'];
    saveNotice: string;
    saveError: string;
    editError: string;
    manageHref: string;
    onCheckRecovery: () => void;
    onPreviewRecovery: (ref: DraftRef) => void;
    onNoticeAction?: (kind: NoticeActionKind) => void;
  } = $props();

  const notices = $derived(
    buildWorkbenchNotices({
      authoring,
      saveNotice,
      saveError,
      editError,
      stableSaveDelivery,
    }),
  );
</script>

{#if recoveryState}
  <Alert type="warning" compact role="status" testId="language-recovery-status">
    {recoveryState.message || '正在检查未决操作…'}
  </Alert>
  {#if !recoveryState.summary}
    <button class="btn" disabled={recoveryState.busy} onclick={onCheckRecovery}>
      再次检查恢复
    </button>
  {:else}
    <button
      class="btn"
      disabled={recoveryState.busy || recoveryState.phase === 'opened'}
      onclick={() => languageRecovery?.recover()}
    >
      查询原操作
    </button>
    <button
      class="btn"
      disabled={recoveryState.busy || recoveryState.summary.cancelRequested || !recoveryState.locked}
      onclick={() => languageRecovery?.cancel()}
    >
      取消未完成操作
    </button>
    {#if recoveryState.summary.status === 'not-applied' && !recoveryState.summary.cancelRequested}
      <button class="btn" disabled={recoveryState.busy} onclick={() => languageRecovery?.retryOriginal()}>
        重试原操作
      </button>
    {/if}
    {#if recoveryState.summary.status === 'saved'}
      <button
        class="btn"
        disabled={recoveryState.busy || !recoveryState.locked}
        onclick={() => languageRecovery?.openSaved()}
      >
        打开已保存修订
      </button>
    {/if}
  {/if}
{/if}
{#if languageState}
  <Alert type="info" compact role="status" testId="language-status">{languageState.message}</Alert>
  {#if languageState.operations.length}
    <ul aria-label="本轮操作结果">
      {#each languageState.operations as operation}
        <li>{operation.id}：{operation.status}</li>
      {/each}
    </ul>
  {/if}
  {#if ['synchronizing', 'running', 'reading', 'unknown'].includes(languageState.phase)}
    <button class="btn" onclick={() => language?.cancel()}>停止接收本轮结果</button>
  {/if}
  {#if ['unknown', 'cancelled', 'recovered'].includes(languageState.phase) && authoring.languageLocked}
    <button class="btn" onclick={() => language?.lookup()}>查询本轮保存结果</button>
  {/if}
  {#if languageState.recovery}
    <button class="btn" onclick={() => onPreviewRecovery(languageState!.recovery!)}>
      查看取消后已保存修订
    </button>
    <a class="linkish" href={manageHref}>返回页面目录重新打开</a>
  {/if}
{/if}
{#if cloudState?.message}<Alert type="info" compact role="status">{cloudState.message}</Alert>{/if}
{#each notices as notice (notice.id)}
  <Alert type={notice.type} compact role={notice.role} testId={notice.testId}>
    <span class="notice-row">
      <span class="notice-text">{notice.message}</span>
      {#if notice.action || notice.secondaryAction}
        <span class="notice-actions">
          {#if notice.action}
            <button
              type="button"
              class="notice-btn"
              class:primary={notice.action.primary}
              onclick={() => onNoticeAction?.(notice.action!.kind)}
            >
              {notice.action.label}
            </button>
          {/if}
          {#if notice.secondaryAction}
            <button
              type="button"
              class="notice-btn"
              onclick={() => onNoticeAction?.(notice.secondaryAction!.kind)}
            >
              {notice.secondaryAction.label}
            </button>
          {/if}
        </span>
      {/if}
    </span>
  </Alert>
{/each}

<style>
  .notice-row {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    width: 100%;
  }
  .notice-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .notice-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .notice-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 24px;
    padding: 2px 10px;
    border: 1px solid currentColor;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 18px;
    cursor: pointer;
    white-space: nowrap;
  }
  .notice-btn.primary {
    border-color: var(--tv-color-bg-active-control, #1476ff);
    background: var(--tv-color-bg-active-control, #1476ff);
    color: #fff;
  }
  .notice-btn:hover {
    opacity: 0.88;
  }
  .notice-btn:focus-visible {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: 2px;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 28px;
    padding: 3px 8px;
    border: 0;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-default, 14px);
    line-height: 20px;
    cursor: pointer;
    text-decoration: none;
  }
  .btn:hover:not(:disabled) {
    background: var(--tv-color-bg-disabled, #f0f0f0);
    color: var(--tv-color-text, #191919);
  }
  .btn:focus-visible {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: 2px;
  }
  .btn:disabled {
    color: var(--tv-color-text-disabled, #c2c2c2);
    cursor: not-allowed;
  }
  .linkish {
    color: var(--tv-color-bg-active-control, #1476ff);
    font-size: var(--tv-font-size-sm, 12px);
    text-decoration: none;
  }
  .linkish:hover {
    text-decoration: underline;
  }
</style>
