<script lang="ts">
  import type { AuthoringIntent } from '@metriccanvas/metric-canvas/types';
  import type { PageComponentView } from '../transient-page';
  import {
    outlineChildrenMap,
    type OutlineChildNode,
  } from './child-locator';
  import { componentListMove } from './component-list-order';
  import type { CanvasAuthoringDraft, ComponentLocator } from './document-edit';

  const {
    components,
    dateDraft,
    busy = false,
    onSelectComponent,
    onSelectLocator,
    onMoveComponent,
    onMoveChild,
  }: {
    components: PageComponentView[];
    dateDraft: CanvasAuthoringDraft | null;
    busy?: boolean;
    onSelectComponent: (componentId: string) => void;
    onSelectLocator?: (locator: ComponentLocator) => void;
    onMoveComponent?: (intent: Extract<AuthoringIntent, { type: 'move_component' }>) => void;
    onMoveChild?: (locator: ComponentLocator, toIndex: number) => void;
  } = $props();

  let collapsedIds = $state<Record<string, boolean>>({});
  let draggingId = $state<string | null>(null);
  let dropTarget = $state<{ componentId: string; after: boolean } | null>(null);
  let orderList = $state<HTMLUListElement | null>(null);
  let dragSession: { componentId: string; pointerId: number; x: number; y: number } | null = null;
  let suppressClick = false;

  $effect((): void => {
    if (busy) {
      clearListDrag();
    }
  });

  const childrenByComponentId = $derived<Map<string, OutlineChildNode[]>>(
    outlineChildrenMap(dateDraft?.canvasDocument),
  );

  function toggleExpand(key: string): void {
    collapsedIds = { ...collapsedIds, [key]: !collapsedIds[key] };
  }

  function clearListDrag(): void {
    dragSession = null;
    draggingId = null;
    dropTarget = null;
  }

  function startListDrag(event: PointerEvent, componentId: string): void {
    suppressClick = false;
    const canDrag = !busy && Boolean(onMoveComponent) && Boolean(dateDraft);
    if (!canDrag || event.button !== 0) {
      return;
    }
    dragSession = { componentId, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  interface ListDropIntent {
    intent: Extract<AuthoringIntent, { type: 'move_component' }>;
    target: { componentId: string; after: boolean };
  }

  function listDropIntent(event: PointerEvent): ListDropIntent | null {
    if (busy || !draggingId || !dateDraft) {
      return null;
    }
    const element = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest('[data-order-component]');
    if (!(element instanceof HTMLElement) || !orderList?.contains(element)) {
      return null;
    }
    const componentId = element.dataset.orderComponent;
    if (componentId === undefined) {
      return null;
    }
    const bounds = element.getBoundingClientRect();
    const after = event.clientY >= bounds.top + bounds.height / 2;
    const intent = componentListMove(dateDraft.authoringSections, draggingId, componentId, after);
    return intent ? { intent, target: { componentId, after } } : null;
  }

  function overListItem(event: PointerEvent): void {
    if (!dragSession || event.pointerId !== dragSession.pointerId) {
      return;
    }
    if (!draggingId && Math.hypot(event.clientX - dragSession.x, event.clientY - dragSession.y) < 6) {
      return;
    }
    draggingId = dragSession.componentId;
    suppressClick = true;
    event.preventDefault();
    dropTarget = listDropIntent(event)?.target ?? null;
    scrollListEdge(event);
  }

  function scrollListEdge(event: PointerEvent): void {
    const container = orderList?.closest('.inspector-content');
    if (!(container instanceof HTMLElement)) {
      return;
    }
    const bounds = container.getBoundingClientRect();
    if (event.clientY < bounds.top + 40) {
      container.scrollTop -= 16;
      return;
    }
    if (event.clientY > bounds.bottom - 40) {
      container.scrollTop += 16;
    }
  }

  function dropListItem(event: PointerEvent): void {
    if (!dragSession || event.pointerId !== dragSession.pointerId) {
      return;
    }
    const drop = listDropIntent(event);
    clearListDrag();
    if (drop) {
      onMoveComponent?.(drop.intent);
    }
  }

  function selectListItem(event: MouseEvent, componentId: string): void {
    if (suppressClick && event.detail > 0) {
      return;
    }
    onSelectComponent(componentId);
  }
</script>

<ul class="mlist" bind:this={orderList}>
  {#each components as component (component.componentId)}
    {@const nested = childrenByComponentId.get(component.componentId) ?? []}
    {@const expanded = nested.length > 0 && !collapsedIds[component.componentId]}
    <li class="outline-node">
      <div class="node-row">
        {#if nested.length > 0}
          <button
            type="button"
            class="expand-btn"
            aria-label={expanded ? `收起 ${component.title ?? component.componentLabel} 子项` : `展开 ${component.title ?? component.componentLabel} 子项`}
            aria-expanded={expanded}
            onclick={(): void => toggleExpand(component.componentId)}
          >{expanded ? '▾' : '▸'}</button>
        {/if}
        <button
          type="button"
          class="component-entry"
          disabled={busy}
          draggable="false"
          data-order-component={component.componentId}
          class:dragging={draggingId === component.componentId}
          class:drop-before={dropTarget?.componentId === component.componentId && !dropTarget.after}
          class:drop-after={dropTarget?.componentId === component.componentId && dropTarget.after}
          onpointerdown={(event): void => startListDrag(event, component.componentId)}
          onpointermove={overListItem}
          onpointerup={dropListItem}
          onpointercancel={clearListDrag}
          onlostpointercapture={clearListDrag}
          onclick={(event): void => selectListItem(event, component.componentId)}
        >
          <span class="entry-dot" aria-hidden="true"></span>
          <span class="entry-copy">
            <b>{component.title ?? component.componentLabel}</b>
            <small>
              {component.componentLabel}{nested.length > 0 ? ` · ${nested.length} 项` : ''}
            </small>
          </span>
          <span class="entry-arrow" aria-hidden="true">›</span>
        </button>
      </div>

      {#if expanded}
        <ul class="child-list" data-outline-parent={component.componentId}>
          {#each nested as child (child.key)}
            {@const canMoveUp = child.index > child.groupStart}
            {@const canMoveDown = child.index < child.groupEnd - 1}
            {@const childHasNested = (child.children?.length ?? 0) > 0}
            {@const childExpanded = childHasNested && !collapsedIds[child.key]}
            <li class="child-node">
              <div class="child-row">
                {#if childHasNested}
                  <button
                    type="button"
                    class="expand-btn small"
                    aria-label={childExpanded ? `收起 ${child.label}` : `展开 ${child.label}`}
                    aria-expanded={childExpanded}
                    onclick={(): void => toggleExpand(child.key)}
                  >{childExpanded ? '▾' : '▸'}</button>
                {/if}
                <button
                  type="button"
                  class="child-entry"
                  disabled={busy}
                  data-outline-child={child.key}
                  onclick={(): void => onSelectLocator?.(child.locator)}
                >
                  <span class="child-copy">
                    <b>{child.label}</b>
                    <small>{child.badge ? `${child.badge} · ` : ''}{child.kindLabel}</small>
                  </span>
                </button>
                {#if onMoveChild && child.groupEnd - child.groupStart > 1}
                  <div class="child-moves">
                    <button
                      type="button"
                      class="move-btn"
                      aria-label={`上移 ${child.label}`}
                      disabled={busy || !canMoveUp}
                      onclick={(): void => onMoveChild?.(child.locator, child.index - 1)}
                    >↑</button>
                    <button
                      type="button"
                      class="move-btn"
                      aria-label={`下移 ${child.label}`}
                      disabled={busy || !canMoveDown}
                      onclick={(): void => onMoveChild?.(child.locator, child.index + 1)}
                    >↓</button>
                  </div>
                {/if}
              </div>

              {#if childExpanded && child.children}
                <ul class="grandchild-list">
                  {#each child.children as grand (grand.key)}
                    <li class="child-row">
                      <button
                        type="button"
                        class="child-entry"
                        disabled={busy}
                        data-outline-child={grand.key}
                        onclick={(): void => onSelectLocator?.(grand.locator)}
                      >
                        <span class="child-copy">
                          <b>{grand.label}</b>
                          <small>{grand.kindLabel}</small>
                        </span>
                      </button>
                      {#if onMoveChild && grand.groupEnd - grand.groupStart > 1}
                        <div class="child-moves">
                          <button
                            type="button"
                            class="move-btn"
                            aria-label={`上移 ${grand.label}`}
                            disabled={busy || grand.index <= grand.groupStart}
                            onclick={(): void => onMoveChild?.(grand.locator, grand.index - 1)}
                          >↑</button>
                          <button
                            type="button"
                            class="move-btn"
                            aria-label={`下移 ${grand.label}`}
                            disabled={busy || grand.index >= grand.groupEnd - 1}
                            onclick={(): void => onMoveChild?.(grand.locator, grand.index + 1)}
                          >↓</button>
                        </div>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .mlist,
  .child-list,
  .grandchild-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .child-list {
    margin: 2px 0 4px 16px;
    padding-left: 8px;
    border-left: 1px dashed #dde1e7;
    gap: 3px;
  }
  .grandchild-list {
    margin: 2px 0 2px 14px;
    padding-left: 8px;
    border-left: 1px dashed #e6e9ee;
    gap: 2px;
  }
  .node-row,
  .child-row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .expand-btn {
    flex: none;
    width: 18px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--tv-color-text-weaken, #808080);
    font-size: 11px;
    cursor: pointer;
  }
  .expand-btn:hover {
    background: #f0f2f5;
    color: var(--tv-color-text, #191919);
  }
  .component-entry {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--tv-color-text, #191919);
    text-align: left;
    font: inherit;
    cursor: pointer;
    touch-action: none;
    transition: background-color 0.12s ease;
  }
  .component-entry:hover:not(:disabled) {
    background: #f4f5f7;
  }
  .component-entry.dragging {
    opacity: 0.45;
  }
  .component-entry.drop-before::before,
  .component-entry.drop-after::after {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    height: 2px;
    background: var(--tv-color-bg-active-control, #1476ff);
  }
  .component-entry.drop-before::before {
    top: -1px;
  }
  .component-entry.drop-after::after {
    bottom: -1px;
  }
  .entry-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #1476ff;
    opacity: 0.7;
    flex: none;
  }
  .entry-copy,
  .child-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .entry-copy b,
  .child-copy b {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entry-copy small,
  .child-copy small {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entry-arrow {
    color: var(--tv-color-text-weaken, #808080);
    font-size: 14px;
    flex: none;
  }
  .child-entry {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    padding: 5px 6px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .child-entry:hover:not(:disabled) {
    background: #f4f5f7;
  }
  .child-moves {
    display: inline-flex;
    gap: 2px;
    flex: none;
  }
  .move-btn {
    width: 20px;
    height: 20px;
    padding: 0;
    border: 1px solid #e2e5ea;
    border-radius: 4px;
    background: #ffffff;
    color: var(--tv-color-text-secondary, #595959);
    font-size: 11px;
    cursor: pointer;
  }
  .move-btn:hover:not(:disabled) {
    background: #f0f2f5;
    color: var(--tv-color-text, #191919);
  }
  .move-btn:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
</style>
