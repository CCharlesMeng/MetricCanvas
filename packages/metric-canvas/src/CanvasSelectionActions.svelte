<script lang="ts">
  import { formatUiMessage } from '@metriccanvas/page/internal';
  import { useUiMessages } from '@metriccanvas/engine/ui/composition';
  import { observeSelectionActions } from './selection-actions';
  let {
    target,
    title,
    componentId,
    index,
    count,
    movable = true,
    allowDelete = false,
    onmove,
    ondelete,
    ondragstart,
  }: {
    target: HTMLElement | null;
    title: string;
    componentId: string;
    index: number;
    count: number;
    movable?: boolean;
    allowDelete?: boolean;
    onmove: (delta: number) => void;
    ondelete: () => void;
    ondragstart?: (event: DragEvent) => void;
  } = $props();
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  let actions = $state<HTMLDivElement>();
  $effect(() => {
    if (!target || !actions) return;
    return observeSelectionActions(target, actions);
  });
</script>

<div bind:this={actions} class="selection-actions" popover="manual" role="group" aria-label={formatUiMessage(ui.authoringActionsAria, componentId)}>
  {#if movable && ondragstart}
    <button
      type="button"
      class="authoring-drag-handle"
      draggable="true"
      aria-label={formatUiMessage(ui.authoringDragAria, componentId)}
      title={ui.authoringDragTitle}
      {ondragstart}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="3" r="1.3"/><circle cx="11" cy="3" r="1.3"/><circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="8" r="1.3"/><circle cx="5" cy="13" r="1.3"/><circle cx="11" cy="13" r="1.3"/></svg>
    </button>
    <span class="separator" aria-hidden="true"></span>
  {/if}
  <span class="selection-title" title={title}>{title}</span>
  {#if movable}
    <button type="button" aria-label={ui.authoringMoveUpAria} disabled={index <= 0} onclick={() => onmove(-1)}>{ui.authoringMoveUp}</button>
    <button type="button" aria-label={ui.authoringMoveDownAria} disabled={index < 0 || index >= count - 1} onclick={() => onmove(1)}>{ui.authoringMoveDown}</button>
  {/if}
  {#if allowDelete}<span class="separator" aria-hidden="true"></span><button type="button" class="delete" aria-label={formatUiMessage(ui.authoringDeleteAria, componentId)} onclick={ondelete}>{ui.authoringDeleteShort}</button>{/if}
</div>

<style>
  .selection-actions { position: fixed; inset: auto; margin: 0; padding: 6px; visibility: hidden; border: 1px solid #d5e4fa; border-radius: 7px; background: linear-gradient(115deg, #f9fcff, #fff 65%); box-shadow: 0 2px 8px rgb(35 93 178 / .055); color: #68778a; font: 11px/1.5 Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; box-sizing: border-box; }
  .selection-actions:popover-open { display: flex; align-items: center; gap: 5px; }
  .selection-title { min-width: 0; max-width: 160px; padding: 0 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: #707d90; }
  button { flex: none; padding: 6px; border: 0; border-radius: 4px; background: transparent; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
  button:hover:not(:disabled) { background: #edf5ff; }
  button:disabled { opacity: .4; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid #246fe3; outline-offset: 1px; }
  .authoring-drag-handle { display: grid; place-items: center; padding: 5px; cursor: grab; touch-action: none; }
  .authoring-drag-handle:hover { color: #246fe3; }
  .delete { color: #c64c4c; }
  .delete:hover:not(:disabled) { background: #fff1f0; }
  .separator { flex: none; width: 1px; height: 16px; background: #e8ebf0; }
</style>
