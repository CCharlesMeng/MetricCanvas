<svelte:options css="injected" />
<script lang="ts">
  import { formatUiMessage } from '@metriccanvas/page/internal';
  import { useUiMessages } from '@metriccanvas/engine/ui/composition';
  import { observeSelectionActions } from './selection-actions';
  import type { SelectedChildInfo } from './child-targeting';

  const {
    target,
    info,
    allowDelete = false,
    onBackToParent,
    onMove,
    onResize,
    onDelete,
    onDragStart,
  }: {
    target: HTMLElement | null;
    info: SelectedChildInfo;
    allowDelete?: boolean;
    onBackToParent: () => void;
    onMove: (toIndex: number) => void;
    onResize?: (delta: number) => void;
    onDelete?: () => void;
    onDragStart?: (event: DragEvent) => void;
  } = $props();

  const readUi = useUiMessages();
  const ui = $derived(readUi());
  let actions = $state<HTMLDivElement>();

  const displayTitle = $derived.by((): string => {
    if (target && info.title === target.getAttribute('data-ioc-filter')) {
      const aria = target.querySelector('[aria-label]')?.getAttribute('aria-label');
      if (aria && aria.trim()) {
        return aria.trim();
      }
    }
    return info.title;
  });

  $effect((): (() => void) | undefined => {
    if (!target || !actions) {
      return undefined;
    }
    return observeSelectionActions(target, actions);
  });

  function gcd(a: number, b: number): number {
    return b === 0 ? a : gcd(b, a % b);
  }

  function formatSpan(current: number, total: number): string {
    if (current >= total) {
      return '100%';
    }
    const d = gcd(current, total);
    return `${current / d}/${total / d}`;
  }

  const widthPresets = $derived(
    info.columnCount === 12 ? ([4, 6, 12] as const) : ([] as const),
  );
</script>

<div
  bind:this={actions}
  class="selection-actions child-selection-actions"
  popover="manual"
  role="group"
  aria-label={formatUiMessage(ui.authoringActionsAria, displayTitle)}
>
  <button
    type="button"
    class="parent-btn"
    aria-label={ui.back}
    title={ui.back}
    onclick={onBackToParent}
  >↑ {ui.back}</button>
  <span class="separator" aria-hidden="true"></span>
  {#if info.movable && onDragStart}
    <button
      type="button"
      class="authoring-drag-handle"
      draggable="true"
      aria-label={formatUiMessage(ui.authoringDragAria, displayTitle)}
      title={ui.authoringDragTitle}
      ondragstart={onDragStart}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="3" r="1.3" />
        <circle cx="11" cy="3" r="1.3" />
        <circle cx="5" cy="8" r="1.3" />
        <circle cx="11" cy="8" r="1.3" />
        <circle cx="5" cy="13" r="1.3" />
        <circle cx="11" cy="13" r="1.3" />
      </svg>
    </button>
  {/if}
  <span class="selection-title" title={displayTitle}>{displayTitle}</span>
  {#if info.movable}
    <button
      type="button"
      aria-label={ui.authoringMoveUpAria}
      disabled={info.index <= info.groupStart}
      onclick={(): void => onMove(info.index - 1)}
    >←</button>
    <button
      type="button"
      aria-label={ui.authoringMoveDownAria}
      disabled={info.index >= info.groupEnd - 1}
      onclick={(): void => onMove(info.index + 1)}
    >→</button>
  {/if}
  {#if info.resizable && onResize && info.span !== undefined && info.columnCount !== undefined}
    {@const currentSpan = info.span}
    {@const colCount = info.columnCount}
    <span class="separator" aria-hidden="true"></span>
    {#if widthPresets.length > 0}
      <span class="preset-group">
        {#each widthPresets as preset}
          <button
            type="button"
            class="preset-btn"
            class:active={currentSpan === preset}
            aria-pressed={currentSpan === preset}
            aria-label={`${formatSpan(preset, colCount)} (${preset}/${colCount})`}
            onclick={(): void => onResize(preset - currentSpan)}
          >{formatSpan(preset, colCount)}</button>
        {/each}
      </span>
    {/if}
    <button
      type="button"
      class="span-btn"
      aria-label={ui.authoringShrink}
      disabled={currentSpan <= 1}
      onclick={(): void => onResize(-1)}
    >−</button>
    <span class="selection-span">{formatSpan(currentSpan, colCount)}</span>
    <button
      type="button"
      class="span-btn"
      aria-label={ui.authoringWiden}
      disabled={currentSpan >= colCount}
      onclick={(): void => onResize(1)}
    >＋</button>
  {/if}
  {#if allowDelete && info.canDelete && onDelete}
    <span class="separator" aria-hidden="true"></span>
    <button
      type="button"
      class="delete"
      aria-label={formatUiMessage(ui.authoringDeleteAria, displayTitle)}
      onclick={onDelete}
    >{ui.authoringDeleteShort}</button>
  {/if}
</div>

<style>
  .selection-actions {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px 6px;
    visibility: hidden;
    border: 1px solid rgba(20, 118, 255, 0.22);
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.98);
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.1);
    color: #595959;
    font: 12px/1.4 Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
    box-sizing: border-box;
  }
  .selection-actions:popover-open {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .parent-btn {
    color: #1476ff;
    font-weight: 500;
  }
  .selection-title {
    min-width: 0;
    max-width: 120px;
    padding: 0 4px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: #191919;
    font-weight: 500;
  }
  .preset-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .preset-btn {
    padding: 3px 6px;
    font-size: 11px;
    color: #595959;
  }
  .preset-btn.active {
    background: rgba(20, 118, 255, 0.12);
    color: #1476ff;
    font-weight: 600;
  }
  .selection-span {
    flex: none;
    min-width: 28px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: #595959;
  }
  .span-btn {
    min-width: 22px;
    padding: 4px 5px;
    font-weight: 600;
  }
  button {
    flex: none;
    padding: 5px 6px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    white-space: nowrap;
  }
  button:hover:not(:disabled) {
    background: #edf5ff;
  }
  button:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }
  button:focus-visible {
    outline: 2px solid #246fe3;
    outline-offset: 1px;
  }
  .authoring-drag-handle {
    display: grid;
    place-items: center;
    padding: 4px;
    cursor: grab;
    touch-action: none;
  }
  .authoring-drag-handle:hover {
    color: #246fe3;
  }
  .delete {
    color: #c64c4c;
  }
  .delete:hover:not(:disabled) {
    background: #fff1f0;
  }
  .separator {
    flex: none;
    width: 1px;
    height: 16px;
    background: #e8ebf0;
  }
</style>
