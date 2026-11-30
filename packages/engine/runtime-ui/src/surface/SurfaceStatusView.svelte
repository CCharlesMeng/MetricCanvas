<svelte:options css="injected" />
<script lang="ts">
  import { isEnglishLocale } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import type { PageState } from './types';

  let { pageState }: { pageState: Exclude<PageState, { phase: 'ready' }> } = $props();
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const en = $derived(isEnglishLocale(readLocale()));
  const ui = $derived(readUi());
</script>

{#if pageState.phase === 'loading'}
  <!-- Local validation finishes before the first real page structure is mounted. -->
{:else if pageState.phase === 'auth-required'}
  <!-- The application owns login; terminated page data must no longer be shown. -->
{:else if pageState.phase === 'version-error'}
  <div class="error-page">
    <h1>{en ? ui.versionErrorTitle : '引擎不支持页面协议版本'}</h1>
    <p>{pageState.error.message}</p>
  </div>
{:else if pageState.phase === 'configuration-error'}
  <div class="error-page">
    <h1>{en ? ui.configErrorTitle : '统一运行时接入配置不完整'}</h1>
    <p><code class="badge">{pageState.error.code}</code></p>
    <p>{pageState.error.message}</p>
  </div>
{:else if pageState.phase === 'input-invalid'}
  <div class="error-page">
    <h1>{en ? 'Invalid or Incomplete Page Inputs' : '页面输入不完整或无效'}</h1>
    <p>{pageState.message}</p>
    <p>{en ? 'Please check the filter values, date granularity, and required inputs in the URL.' : '请检查链接中的筛选值、日期粒度及必需输入。'}</p>
  </div>
{:else if pageState.phase === 'invalid' && pageState.errors.length > 0}
  <div class="error-page">
    <h1>{en ? ui.invalidPageTitle : '页面文档未通过校验'}</h1>
    <p class="muted">{en ? 'Fix the errors below and save to refresh automatically.' : '修复以下错误后保存，页面会自动刷新。'}</p>
    <ul class="errors">
      {#each pageState.errors as error}
        <li>
          <code class="badge">{error.type}</code>
          <code class="path">{error.path}</code>
          <span>{error.message}</span>
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .muted {
    color: var(--mc-color-muted);
  }
  .error-page h1 {
    font-size: 20px;
  }
  .errors {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0;
    list-style: none;
  }
  .errors li {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 10px 14px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    border-radius: 8px;
    font-size: 14px;
  }
  .badge {
    color: var(--mc-color-danger);
    font-size: 12px;
    font-weight: 700;
  }
  .path {
    color: var(--mc-color-muted);
    font-size: 13px;
  }
</style>
