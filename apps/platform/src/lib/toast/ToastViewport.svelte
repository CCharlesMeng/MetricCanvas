<script lang="ts">
  import { Alert } from '@metriccanvas/ui';
  import { fly } from 'svelte/transition';
  import type { PlatformToast, ToastItem } from './toast-store.svelte';

  const { toast }: { toast: PlatformToast } = $props();

  function roleOf(item: ToastItem): 'alert' | 'status' {
    return item.type === 'error' || item.type === 'warning' ? 'alert' : 'status';
  }

  function triggerAction(item: ToastItem): void {
    const handler = item.action?.onclick;
    toast.dismiss(item.id);
    handler?.();
  }
</script>

{#if toast.items.length > 0}
  <div class="toast-viewport" data-testid="platform-toast-viewport" aria-live="polite">
    {#each toast.items as item (`${item.id}-${item.revision}`)}
      <div
        class="toast-item"
        in:fly={{ y: -12, duration: 180 }}
        out:fly={{ y: -8, duration: 140 }}
        onmouseenter={(): void => toast.pause(item.id)}
        onmouseleave={(): void => toast.resume(item.id)}
        onfocusin={(): void => toast.pause(item.id)}
        onfocusout={(): void => toast.resume(item.id)}
        role="presentation"
      >
        <Alert
          type={item.type}
          closable
          role={roleOf(item)}
          testId={`platform-toast-${item.type}`}
          onclose={(): void => toast.dismiss(item.id)}
        >
          <span class="toast-body">
            <span class="toast-message">{item.message}</span>
            {#if item.action}
              <button type="button" class="toast-action" onclick={(): void => triggerAction(item)}>
                {item.action.label}
              </button>
            {/if}
          </span>
        </Alert>
      </div>
    {/each}
  </div>
{/if}

<style>
  .toast-viewport {
    position: absolute;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 2100;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: min(480px, calc(100% - 32px));
    pointer-events: none;
  }
  .toast-item {
    width: 100%;
    pointer-events: auto;
    border-radius: var(--tv-border-radius-lg, 8px);
    box-shadow: 0 6px 20px rgb(25 25 25 / 12%);
  }
  .toast-item :global(.alert) {
    margin: 0;
  }
  .toast-body {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .toast-action {
    padding: 0;
    border: 0;
    background: none;
    color: var(--tv-color-icon-control-active, #1476ff);
    font-size: var(--tv-font-size-default, 14px);
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .toast-action:hover {
    text-decoration: underline;
  }
  .toast-action:focus-visible {
    outline: 2px solid var(--tv-color-icon-control-active, #1476ff);
    outline-offset: 2px;
    border-radius: 2px;
  }
</style>
