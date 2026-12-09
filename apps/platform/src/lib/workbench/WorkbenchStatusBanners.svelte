<script lang="ts">
  import { Alert } from '@metriccanvas/ui';
  import type { AuthoringSnapshot, DraftRef } from './session/authoring-coordinator';
  import type { createAuthoringLanguage, LanguageSnapshot } from './ai-bridge/authoring-language';
  import type { createAuthoringLanguageRecovery, LanguageRecoverySnapshot } from './ai-bridge/authoring-language-recovery';
  import type { WorkingAgentState } from './ai-bridge/working-copy-agent';

  let {
    recoveryState,
    languageRecovery,
    languageState,
    language,
    cloudState,
    authoring,
    saveNotice,
    saveError,
    editError,
    manageHref,
    onCheckRecovery,
    onPreviewRecovery,
  }: {
    recoveryState: LanguageRecoverySnapshot | null;
    languageRecovery: ReturnType<typeof createAuthoringLanguageRecovery> | null;
    languageState: LanguageSnapshot | null;
    language: ReturnType<typeof createAuthoringLanguage> | null;
    cloudState: WorkingAgentState | null;
    authoring: AuthoringSnapshot;
    saveNotice: string;
    saveError: string;
    editError: string;
    manageHref: string;
    onCheckRecovery: () => void;
    onPreviewRecovery: (ref: DraftRef) => void;
  } = $props();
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
{#if saveNotice}<Alert type="success" compact role="status">{saveNotice}</Alert>{/if}
{#if authoring.sync?.lastSaved?.revision?.isDraft === false}<Alert type="success" compact role="status">当前页面已发布。</Alert>{/if}
{#if authoring.sync}
  {#if authoring.sync.protection === 'failed'}
    <Alert type="error" compact role="alert">浏览器保护失败，请勿关闭页面。{authoring.sync.message}</Alert>
  {:else if authoring.sync.phase === 'unknown'}
    <Alert type="warning" compact role="status" testId="authoring-save-state">
      保存结果未确认，已停止重复发送。工作副本与原操作记录仍在此浏览器保护。
    </Alert>
  {:else if authoring.sync.pending > 0}
    <Alert type="info" compact role="status">
      {authoring.sync.protection === 'protected' ? '已在浏览器保护' : '正在保护到浏览器'}，待同步 {authoring.sync.pending} 个操作。{authoring.sync.message}
    </Alert>
  {:else if authoring.dirty}
    <Alert type="info" compact role="status" testId="authoring-save-state">
      {authoring.sync.protection === 'protected' ? '已在此浏览器保护，尚未保存到服务端。' : '正在保护当前修改…'}
    </Alert>
  {:else if authoring.sync.lastSaved}
    <Alert type="success" compact role="status" testId="authoring-save-state">草稿已保存。</Alert>
  {/if}
{/if}
{#if saveError || authoring.error}
  <Alert type="error" compact role="alert">{saveError || authoring.error}</Alert>
{/if}
{#if authoring.save?.status === 'unknown'}
  <Alert type="error" compact role="alert">
    保存结果未确定，已暂停再次保存。{authoring.save.message} 工作副本仅在本页内存中，尚无浏览器恢复保护。
  </Alert>
{/if}
{#if authoring.save?.status === 'rejected'}
  <Alert type="error" compact role="alert">{authoring.save.code}：{authoring.save.message}</Alert>
{/if}
{#if editError}<Alert type="error" compact role="alert">{editError}</Alert>{/if}

<style>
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
