<svelte:options css="injected" />
<script lang="ts">
  import { formatUiMessage, localizeEngineErrorMessage } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import type { PageState } from './types';

  const { pageState }: { pageState: Exclude<PageState, { phase: 'ready' }> } = $props();
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
  let copied = $state(false);

  async function copyDiagnostics(
    errors: ReadonlyArray<{ type: string; path: string; message: string }>,
  ): Promise<void> {
    const text = errors.map((e): string => `[${e.type}] ${e.path}: ${e.message}`).join('\n');
    try {
      await navigator.clipboard?.writeText(text);
      copied = true;
      setTimeout((): void => { copied = false; }, 1800);
    } catch {
      copied = false;
    }
  }
</script>

{#if pageState.phase === 'loading'}
  <!-- Local validation finishes before the first real page structure is mounted. -->
{:else if pageState.phase === 'auth-required'}
  <!-- The application owns login; terminated page data must no longer be shown. -->
{:else if pageState.phase === 'version-error'}
  <div class="error-page">
    <h1>{ui.versionErrorTitle}</h1>
    <p class="muted">{localizeEngineErrorMessage(pageState.error.message, locale)}</p>
  </div>
{:else if pageState.phase === 'configuration-error'}
  <div class="error-page">
    <h1>{ui.configErrorTitle}</h1>
    <p class="muted">{localizeEngineErrorMessage(pageState.error.message, locale)}</p>
    <p><code class="badge">{pageState.error.code}</code></p>
  </div>
{:else if pageState.phase === 'input-invalid'}
  <div class="error-page">
    <h1>{ui.invalidInputsTitle}</h1>
    <p>{localizeEngineErrorMessage(pageState.message, locale)}</p>
    <p class="muted">{ui.invalidInputsHint}</p>
  </div>
{:else if pageState.phase === 'invalid' && pageState.errors.length > 0}
  <div class="error-page">
    <h1>{ui.invalidPageTitle}</h1>
    <p class="muted">{ui.fixErrorsHint}</p>
    <details class="diagnostic-details">
      <summary>{formatUiMessage(ui.diagnosticDetailsSummary, pageState.errors.length)}</summary>
      <div class="diagnostic-toolbar">
        <button type="button" class="copy-btn" onclick={(): undefined => void copyDiagnostics(pageState.errors)}>
          {copied ? ui.copiedDiagnosticDetails : ui.copyDiagnosticDetails}
        </button>
      </div>
      <ul class="errors">
        {#each pageState.errors as error}
          <li>
            <code class="badge">{error.type}</code>
            <code class="path">{error.path}</code>
            <span>{error.message}</span>
          </li>
        {/each}
      </ul>
    </details>
  </div>
{/if}

<style>
  .error-page {
    max-width: 720px;
    margin: 24px auto;
    padding: 20px 24px;
    background: var(--mc-color-surface, #ffffff);
    border: 1px solid var(--mc-color-border, #e5e7eb);
    border-radius: 10px;
  }
  .muted {
    color: var(--mc-color-muted);
    margin: 6px 0 0;
    font-size: 14px;
    line-height: 1.6;
  }
  .error-page h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }
  .diagnostic-details {
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--mc-color-border, #f0f0f0);
  }
  .diagnostic-details summary {
    cursor: pointer;
    font-size: 13px;
    color: var(--mc-color-muted);
    user-select: none;
  }
  .diagnostic-toolbar {
    display: flex;
    justify-content: flex-end;
    margin: 10px 0 8px;
  }
  .copy-btn {
    padding: 4px 10px;
    border: 1px solid var(--mc-color-border, #d4d4d8);
    border-radius: 6px;
    background: var(--mc-color-surface, #ffffff);
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .copy-btn:hover {
    background: var(--mc-color-canvas, #f5f5f5);
  }
  .errors {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .errors li {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 10px 14px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    border-radius: 8px;
    font-size: 13px;
  }
  .badge {
    color: var(--mc-color-danger);
    font-size: 12px;
    font-weight: 700;
  }
  .path {
    color: var(--mc-color-muted);
    font-size: 12px;
  }
</style>
