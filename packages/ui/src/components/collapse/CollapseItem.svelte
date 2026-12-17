<svelte:options css="injected" />
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { getCollapse, type CollapseItemName } from './collapse-context';

  // Copied from OpenTiny OS Theme 3.32.0 CollapseItem reference implementation.
  const {
    name,
    title,
    hint = '',
    disabled = false,
    children,
  }: {
    name: CollapseItemName;
    title: string;
    hint?: string;
    disabled?: boolean;
    children?: Snippet;
  } = $props();

  const group = getCollapse();
  const id = $props.id();
  const open = $derived(group.isOpen(name));
</script>

<div class="mc-ui-collapse-item" class:compact={group.compact}>
  <button
    type="button"
    id={`${id}-head`}
    aria-expanded={open}
    aria-controls={`${id}-panel`}
    {disabled}
    onclick={(): void => group.toggle(name)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10.56 7.43c.32.31.32.82 0 1.13l-4.1 4.1c-.23.24-.61.24-.85 0a.61.61 0 0 1 0-.85L9.43 8 5.61 4.18a.607.607 0 0 1-.06-.78l.06-.07c.24-.24.62-.24.85 0l4.1 4.1Z" />
    </svg>
    <span class="heading">{title}</span>
    {#if hint}<span class="hint">{hint}</span>{/if}
  </button>
  <div class="panel" role="region" id={`${id}-panel`} aria-labelledby={`${id}-head`} hidden={!open}>
    {@render children?.()}
  </div>
</div>

<style>
  .mc-ui-collapse-item {
    color: var(--tv-color-text, #191919);
    background: var(--tv-color-bg-3, #ffffff);
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .mc-ui-collapse-item.compact {
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    overflow: hidden;
  }
  button {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 36px;
    margin: 0;
    padding: 8px 12px;
    border: 0;
    border-radius: 0;
    text-align: start;
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    line-height: 1.5;
    color: inherit;
    background: var(--tv-color-bg, #f5f5f5);
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: -2px;
  }
  button:disabled {
    color: var(--tv-color-text-disabled, #c2c2c2);
    cursor: not-allowed;
  }
  svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: var(--tv-color-icon, #808080);
    transition: transform 0.15s ease;
  }
  button[aria-expanded='true'] svg {
    transform: rotate(90deg);
  }
  .heading {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .hint {
    flex: none;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 400;
    color: var(--tv-color-text-weaken, #808080);
  }
  .panel {
    padding: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 1.5;
  }
</style>
