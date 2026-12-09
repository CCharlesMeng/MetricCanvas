<svelte:options css="injected" />
<script lang="ts">
  import { localizeEngineErrorMessage } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import type { PageState } from './types';

  let { pageState }: { pageState: Exclude<PageState, { phase: 'ready' }> } = $props();
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
</script>

{#if pageState.phase === 'loading'}
  <!-- Local validation finishes before the first real page structure is mounted. -->
{:else if pageState.phase === 'auth-required'}
  <!-- The application owns login; terminated page data must no longer be shown. -->
{:else if pageState.phase === 'version-error'}
  <div class="error-page">
    <h1>{ui.versionErrorTitle}</h1>
    <p>{localizeEngineErrorMessage(pageState.error.message, locale)}</p>
  </div>
{:else if pageState.phase === 'configuration-error'}
  <div class="error-page">
    <h1>{ui.configErrorTitle}</h1>
    <p><code class="badge">{pageState.error.code}</code></p>
    <p>{localizeEngineErrorMessage(pageState.error.message, locale)}</p>
  </div>
{:else if pageState.phase === 'input-invalid'}
  <div class="error-page">
    <h1>{ui.invalidInputsTitle}</h1>
    <p>{localizeEngineErrorMessage(pageState.message, locale)}</p>
    <p>{ui.invalidInputsHint}</p>
  </div>
{:else if pageState.phase === 'invalid' && pageState.errors.length > 0}
  <div class="error-page">
    <h1>{ui.invalidPageTitle}</h1>
    <p class="muted">{ui.fixErrorsHint}</p>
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
