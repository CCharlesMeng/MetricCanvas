<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    canDeleteCollectionItem,
    canMoveCollectionItem,
    findCollectionItemIndex,
    type CollectionItemSummary,
  } from './collection-editor-helpers';

  const {
    heading,
    listAriaLabel,
    listRole = 'listbox',
    backLabel,
    items,
    activeKey = null,
    minItems = 0,
    busy = false,
    fieldBinding,
    addLabel,
    onSelect,
    onReorder,
    onAdd,
    onDelete,
    detail,
    footer,
  }: {
    heading: string;
    listAriaLabel: string;
    listRole?: 'listbox' | 'list';
    backLabel?: string;
    items: CollectionItemSummary[];
    activeKey?: string | null;
    minItems?: number;
    busy?: boolean;
    fieldBinding?: string;
    addLabel?: string;
    onSelect: (key: string | null) => void;
    onReorder?: (fromIndex: number, toIndex: number) => void;
    onAdd?: () => void;
    onDelete?: (index: number) => void;
    detail?: Snippet<[CollectionItemSummary, number]>;
    footer?: Snippet;
  } = $props();

  const activeIndex = $derived(findCollectionItemIndex(items, activeKey));
  const activeItem = $derived(activeIndex >= 0 ? items[activeIndex] : null);
  const deleteAllowed = $derived(canDeleteCollectionItem(items.length, minItems));
  const deleteMinHint = $derived(`至少保留 ${Math.max(1, minItems)} 项`);

  function handleSelect(key: string): void {
    if (busy) {
      return;
    }
    onSelect(key);
  }

  function handleRowKeydown(event: KeyboardEvent, key: string): void {
    if (busy) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(key);
    }
  }

  function handleMove(event: MouseEvent, index: number, delta: -1 | 1): void {
    event.stopPropagation();
    if (busy || !onReorder) {
      return;
    }
    onReorder(index, index + delta);
  }

  function handleDelete(event: MouseEvent, index: number): void {
    event.stopPropagation();
    if (busy || !onDelete || !deleteAllowed) {
      return;
    }
    onDelete(index);
  }
</script>

<div class="collection-editor" data-field-binding={fieldBinding}>
  {#if activeItem && detail}
    <div class="collection-detail">
      <button
        type="button"
        class="drill-back"
        disabled={busy}
        onclick={(): void => onSelect(null)}
      >
        <span aria-hidden="true">‹</span>
        <span>返回{backLabel ?? heading}</span>
      </button>
      {@render detail(activeItem, activeIndex)}
    </div>
  {:else}
    <div class="section-head">
      <span>{heading}（{items.length}）</span>
      {#if onAdd && addLabel}
        <button type="button" class="add-btn" disabled={busy} onclick={onAdd}>
          + {addLabel}
        </button>
      {/if}
    </div>

    {#if listRole === 'list'}
      <div class="collection-list" role="list" aria-label={listAriaLabel}>
        {#each items as item, index (item.key)}
          <div class="collection-row" class:disabled={busy} role="listitem">
            <button
              type="button"
              class="row-trigger"
              disabled={busy}
              onclick={(): void => handleSelect(item.key)}
            >
              <span class="row-title">{item.title}</span>
              {#if item.badge}
                <span class="row-badge">{item.badge}</span>
              {/if}
              {#if item.meta}
                <span class="row-meta">{item.meta}</span>
              {/if}
            </button>
            {#if onReorder && item.canReorder !== false}
              <span class="row-moves">
                <button
                  type="button"
                  class="action-btn"
                  aria-label={`上移 ${item.title}`}
                  disabled={busy || !canMoveCollectionItem(item, index, items.length, -1)}
                  onclick={(event): void => handleMove(event, index, -1)}
                >↑</button>
                <button
                  type="button"
                  class="action-btn"
                  aria-label={`下移 ${item.title}`}
                  disabled={busy || !canMoveCollectionItem(item, index, items.length, 1)}
                  onclick={(event): void => handleMove(event, index, 1)}
                >↓</button>
              </span>
            {/if}
            {#if onDelete}
              <button
                type="button"
                class="action-btn danger"
                aria-label={`删除 ${item.title}`}
                title={deleteAllowed ? `删除 ${item.title}` : deleteMinHint}
                disabled={busy || !deleteAllowed}
                onclick={(event): void => handleDelete(event, index)}
              >×</button>
            {/if}
            <span class="row-chevron" aria-hidden="true">›</span>
          </div>
        {/each}
      </div>
    {:else}
      <div class="collection-list" role="listbox" aria-label={listAriaLabel}>
        {#each items as item, index (item.key)}
          <div
            class="collection-row"
            class:disabled={busy}
            role="option"
            tabindex={busy ? -1 : 0}
            aria-selected={activeKey === item.key}
            onclick={(): void => handleSelect(item.key)}
            onkeydown={(event): void => handleRowKeydown(event, item.key)}
          >
            <span class="row-title">{item.title}</span>
            {#if item.badge}
              <span class="row-badge">{item.badge}</span>
            {/if}
            {#if item.meta}
              <span class="row-meta">{item.meta}</span>
            {/if}
            {#if onReorder && item.canReorder !== false}
              <span class="row-moves">
                <button
                  type="button"
                  class="action-btn"
                  aria-label={`上移 ${item.title}`}
                  disabled={busy || !canMoveCollectionItem(item, index, items.length, -1)}
                  onclick={(event): void => handleMove(event, index, -1)}
                >↑</button>
                <button
                  type="button"
                  class="action-btn"
                  aria-label={`下移 ${item.title}`}
                  disabled={busy || !canMoveCollectionItem(item, index, items.length, 1)}
                  onclick={(event): void => handleMove(event, index, 1)}
                >↓</button>
              </span>
            {/if}
            {#if onDelete}
              <button
                type="button"
                class="action-btn danger"
                aria-label={`删除 ${item.title}`}
                title={deleteAllowed ? `删除 ${item.title}` : deleteMinHint}
                disabled={busy || !deleteAllowed}
                onclick={(event): void => handleDelete(event, index)}
              >×</button>
            {/if}
            <span class="row-chevron" aria-hidden="true">›</span>
          </div>
        {/each}
      </div>
    {/if}

    {#if footer}
      <div class="collection-footer">
        {@render footer()}
      </div>
    {/if}
  {/if}
</div>

<style>
  .collection-editor,
  .collection-detail {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .add-btn {
    border: 0;
    background: transparent;
    padding: 2px 4px;
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-bg-active-control, #1476ff);
    cursor: pointer;
  }
  .add-btn:hover:not(:disabled) {
    text-decoration: underline;
  }
  .add-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .collection-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .collection-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 7px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
    font-size: var(--tv-font-size-sm, 12px);
    transition: background 0.12s ease;
  }
  .collection-row:hover:not(.disabled) {
    background: rgba(25, 25, 25, 0.045);
  }
  .collection-row.disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .row-trigger {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row-trigger:disabled {
    cursor: not-allowed;
  }
  .row-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--tv-color-text, #191919);
    font-weight: 500;
  }
  .row-badge {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    background: #eef4ff;
    color: var(--tv-color-bg-active-control, #1476ff);
    font-size: 11px;
    font-weight: 500;
    line-height: 16px;
  }
  .row-meta {
    flex: none;
    max-width: 96px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .row-moves {
    display: inline-flex;
    gap: 1px;
    flex: none;
  }
  .action-btn {
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--tv-color-text-weaken, #808080);
    cursor: pointer;
    padding: 0;
    font-size: 12px;
    line-height: 1;
  }
  .action-btn:hover:not(:disabled) {
    background: rgba(25, 25, 25, 0.08);
    color: var(--tv-color-text, #191919);
  }
  .action-btn.danger:hover:not(:disabled) {
    background: #fff5f5;
    color: #c7000b;
  }
  .action-btn:disabled {
    opacity: 0.28;
    cursor: not-allowed;
  }
  .row-chevron {
    flex: none;
    color: var(--tv-color-text-weaken, #808080);
  }
  .drill-back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    align-self: flex-start;
    padding: 2px 0 6px;
    border: 0;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    cursor: pointer;
  }
  .drill-back:hover:not(:disabled) {
    color: var(--tv-color-text, #191919);
  }
  .drill-back:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .collection-footer {
    margin-top: 2px;
    padding-top: 10px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
</style>
