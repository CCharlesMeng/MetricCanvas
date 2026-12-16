<script lang="ts">
  import { Alert } from '@metriccanvas/ui';
  import type { AuthoringSnapshot, DraftRef } from './session/authoring-coordinator';
  import type { StableSavePort } from './session/authoring-sync';
  import type { createAuthoringLanguage, LanguageSnapshot } from './ai-bridge/authoring-language';
  import type {
    createAuthoringLanguageRecovery,
    LanguageRecoverySnapshot,
  } from './ai-bridge/authoring-language-recovery';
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

  const OPERATION_STATUS_LABELS: Record<string, string> = {
    applied: '已应用',
    saved: '已保存',
    waiting: '等待中',
    failed: '失败',
    unknown: '状态未确认',
    text: '文本回复',
    cancelled: '已取消',
  };

  function formatOperationStatus(status: string): string {
    return OPERATION_STATUS_LABELS[status] ?? status;
  }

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
    <span class="notice-row">
      <span class="notice-text">{recoveryState.message || '正在检查未完成的操作…'}</span>
      <span class="notice-actions">
        {#if !recoveryState.summary}
          <button type="button" class="notice-btn" disabled={recoveryState.busy} onclick={onCheckRecovery}>
            再次检查恢复
          </button>
        {:else}
          <button
            type="button"
            class="notice-btn primary"
            disabled={recoveryState.busy || recoveryState.phase === 'opened'}
            onclick={(): Promise<void> | undefined => languageRecovery?.recover()}
          >
            查询原操作
          </button>
          <button
            type="button"
            class="notice-btn"
            disabled={recoveryState.busy || recoveryState.summary.cancelRequested || !recoveryState.locked}
            onclick={(): Promise<void> | undefined => languageRecovery?.cancel()}
          >
            取消未完成操作
          </button>
          {#if recoveryState.summary.status === 'not-applied' && !recoveryState.summary.cancelRequested}
            <button
              type="button"
              class="notice-btn"
              disabled={recoveryState.busy}
              onclick={(): Promise<void> | undefined => languageRecovery?.retryOriginal()}
            >
              重试原操作
            </button>
          {/if}
          {#if recoveryState.summary.status === 'saved'}
            <button
              type="button"
              class="notice-btn primary"
              disabled={recoveryState.busy || !recoveryState.locked}
              onclick={(): Promise<void> | undefined => languageRecovery?.openSaved()}
            >
              打开已保存修订
            </button>
          {/if}
        {/if}
      </span>
    </span>
  </Alert>
{/if}
{#if languageState}
  <Alert type="info" compact role="status" testId="language-status">
    <div class="language-alert">
      <span class="notice-row">
        <span class="notice-text">{languageState.message}</span>
        <span class="notice-actions">
          {#if ['synchronizing', 'running', 'reading', 'unknown'].includes(languageState.phase)}
            <button type="button" class="notice-btn" onclick={(): void => language?.cancel()}>停止接收本轮结果</button>
          {/if}
          {#if ['unknown', 'cancelled', 'recovered'].includes(languageState.phase) && authoring.languageLocked}
            <button type="button" class="notice-btn primary" onclick={(): Promise<void> | undefined => language?.lookup()}>查询本轮保存结果</button>
          {/if}
          {#if languageState.recovery}
            {@const recovery = languageState.recovery}
            <button type="button" class="notice-btn" onclick={(): void => onPreviewRecovery(recovery)}>
              查看取消后已保存修订
            </button>
            <a class="linkish" href={manageHref}>返回页面目录重新打开</a>
          {/if}
        </span>
      </span>
      {#if languageState.operations.length}
        <details class="op-details">
          <summary>查看本轮执行明细（{languageState.operations.length}）</summary>
          <ul class="op-list" aria-label="本轮操作结果">
            {#each languageState.operations as operation}
              <li>{operation.id}：{formatOperationStatus(operation.status)}</li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  </Alert>
{/if}
{#if cloudState?.message}<Alert type="info" compact role="status">{cloudState.message}</Alert>{/if}
{#each notices as notice (notice.id)}
  <Alert type={notice.type} compact role={notice.role} testId={notice.testId}>
    <span class="notice-row">
      <span class="notice-text">{notice.message}</span>
      {#if notice.action || notice.secondaryAction}
        <span class="notice-actions">
          {#if notice.action}
            {@const action = notice.action}
            <button
              type="button"
              class="notice-btn"
              class:primary={action.primary}
              onclick={(): void => onNoticeAction?.(action.kind)}
            >
              {action.label}
            </button>
          {/if}
          {#if notice.secondaryAction}
            {@const secondaryAction = notice.secondaryAction}
            <button
              type="button"
              class="notice-btn"
              onclick={(): void => onNoticeAction?.(secondaryAction.kind)}
            >
              {secondaryAction.label}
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
  .notice-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .language-alert {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }
  .op-details {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .op-details summary {
    cursor: pointer;
    user-select: none;
  }
  .op-list {
    margin: 4px 0 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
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
