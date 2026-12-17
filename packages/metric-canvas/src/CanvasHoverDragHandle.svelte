<svelte:options css="injected" />
<script lang="ts">
  import { formatUiMessage } from '@metriccanvas/page/internal';
  import { useUiMessages } from '@metriccanvas/engine/ui/composition';
  import { observeSelectionActions } from './selection-actions';

  const {
    target,
    componentId,
    ondragstart,
    onpointerenter,
    onpointerleave,
  }: {
    target: HTMLElement | null;
    componentId: string;
    ondragstart: (event: DragEvent) => void;
    onpointerenter: () => void;
    onpointerleave: () => void;
  } = $props();

  const readUi = useUiMessages();
  const ui = $derived(readUi());
  let actions = $state<HTMLDivElement>();

  $effect((): (() => void) | undefined => {
    if (!target || !actions) {
      return undefined;
    }
    return observeSelectionActions(target, actions);
  });
</script>
<div
  bind:this={actions}
  class="hover-drag-handle"
  popover="manual"
  role="presentation"
  {onpointerenter}
  {onpointerleave}
>
  <button
    type="button"
    class="authoring-drag-handle"
    draggable="true"
    aria-label={formatUiMessage(ui.authoringDragAria, componentId)}
    title={ui.authoringDragTitle}
    {ondragstart}
  >
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="3" r="1.3" />
      <circle cx="11" cy="3" r="1.3" />
      <circle cx="5" cy="8" r="1.3" />
      <circle cx="11" cy="8" r="1.3" />
      <circle cx="5" cy="13" r="1.3" />
      <circle cx="11" cy="13" r="1.3" />
    </svg>
  </button>
</div>
<style>
  .hover-drag-handle {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 3px;
    visibility: hidden;
    border: 1px solid #d5e4fa;
    border-radius: 6px;
    background: linear-gradient(115deg, #f9fcff, #fff 65%);
    box-shadow: 0 2px 8px rgb(35 93 178 / .055);
    box-sizing: border-box;
  }
  .hover-drag-handle:popover-open { display: flex; align-items: center; }
  button {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: #5b6474;
    cursor: grab;
    touch-action: none;
  }
  button:hover { background: #edf5ff; color: #246fe3; }
  button:focus-visible { outline: 2px solid #246fe3; outline-offset: 1px; }
</style>
