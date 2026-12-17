<svelte:options css="injected" />
<script lang="ts">
  import type { Snippet } from 'svelte';
  import CloseIcon from '../../shared/CloseIcon.svelte';
  import { useUiMessages } from '../../shared/messages';
  import AlertIcon from './AlertIcon.svelte';

  type AlertType = 'info' | 'success' | 'warning' | 'error' | 'simple';
  const {
    type = 'info',
    size = 'normal',
    title,
    description = '',
    children,
    showIcon = true,
    showTitle = true,
    closable = false,
    compact = false,
    role = 'alert',
    testId,
    onclose,
  }: {
    type?: AlertType;
    size?: 'normal' | 'large';
    title?: string;
    description?: string;
    children?: Snippet;
    showIcon?: boolean;
    showTitle?: boolean;
    closable?: boolean;
    compact?: boolean;
    role?: 'alert' | 'status' | 'note';
    testId?: string;
    onclose?: () => void;
  } = $props();

  const id = $props.id();
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const titles = $derived({
    info: ui.alertInfo,
    success: ui.alertSuccess,
    warning: ui.alertWarning,
    error: ui.alertError,
    simple: '',
  });
  let visible = $state(true);
  const heading = $derived(size === 'large' && showTitle ? title || titles[type] : '');

  function dismiss(): void {
    visible = false;
    onclose?.();
  }
</script>

{#if visible}
  <div
    class="alert {type}"
    class:large={size === 'large'}
    class:compact
    {role}
    data-testid={testId}
    aria-labelledby={heading ? `${id}-title` : undefined}
    aria-describedby={`${id}-description`}
  >
    {#if showIcon}<span class="status-icon"><AlertIcon {type} /></span>{/if}
    <div class="content">
      {#if heading}<div class="title" id={`${id}-title`}>{heading}</div>{/if}
      <div class="description" id={`${id}-description`}>
        {#if children}{@render children()}{:else}{description}{/if}
      </div>
    </div>
    {#if closable}
      <button type="button" class="close" aria-label={ui.closeAlert} onclick={dismiss}><CloseIcon /></button>
    {/if}
  </div>
{/if}

<style>
  /* Copied from OpenTiny OS Theme 3.32.0 Alert reference implementation. */
  .alert {
    position: relative;
    display: flex;
    align-items: flex-start;
    line-height: 1.5;
    padding: 9px 16px;
    margin: 12px 0;
    border-radius: var(--tv-border-radius-lg, 8px);
    background: var(--tv-color-info-bg-light, #deecff);
    --status-color: var(--tv-color-icon-control-active, #1476ff);
  }
  .success {
    background: var(--tv-color-success-bg-light, #e6f2d5);
    --status-color: var(--tv-color-success-icon, #5cb300);
  }
  .warning {
    background: var(--tv-color-warn-bg-light, #ffebd1);
    --status-color: var(--tv-color-warn-icon, #ff8800);
  }
  .error {
    background: var(--tv-color-error-bg-light, #fce3e1);
    --status-color: var(--tv-color-error-icon, #f23030);
  }
  .simple {
    background: var(--tv-color-bg, #f5f5f5);
  }
  .large {
    padding: 16px;
    margin: 0;
  }
  .compact {
    margin: 0;
    padding: 6px 12px;
    border-radius: 0;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .compact .description {
    font-size: var(--tv-font-size-sm, 12px);
    margin-right: 0;
  }
  .status-icon {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 2px 8px 0 0;
    color: var(--status-color);
  }
  .large .status-icon {
    width: 20px;
    height: 20px;
  }
  .content {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
  }
  .title,
  .description {
    margin-right: 28px;
  }
  .title {
    font-size: 16px;
    font-weight: 600;
    margin-bottom: 4px;
    color: var(--tv-color-text, #191919);
  }
  .description {
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .close {
    position: absolute;
    right: 12px;
    top: 10px;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--tv-color-icon, #808080);
    cursor: pointer;
  }
  .close:hover {
    color: var(--tv-color-icon-hover, #191919);
  }
  .close:focus-visible {
    outline: 2px solid var(--tv-color-icon-control-active, #1476ff);
    outline-offset: 2px;
  }
</style>
