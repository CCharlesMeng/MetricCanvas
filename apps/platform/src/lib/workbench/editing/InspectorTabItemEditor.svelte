<script lang="ts">
  import { Input } from '@metriccanvas/ui';
  import {
    catalogLabelOf,
    componentDisplayLabel,
    resolveAuthoringNode,
    rootLocatorOf,
    tabChildComponents,
    type ResolvedAuthoringNode,
  } from './child-locator';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from './document-edit';
  import { editTabLabel } from './schema-editor';

  const {
    draft,
    locator,
    busy = false,
    onApplyDraft,
    onSelectLocator,
    onMoveChild,
    onDeleteChild,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
    onSelectLocator?: (locator: ComponentLocator) => void;
    onMoveChild?: (locator: ComponentLocator, toIndex: number) => void;
    onDeleteChild?: (locator: ComponentLocator) => void;
  } = $props();

  const node = $derived.by((): Extract<ResolvedAuthoringNode, { kind: 'tab' }> | null => {
    const resolved = resolveAuthoringNode(draft.canvasDocument, locator);
    return resolved?.kind === 'tab' ? resolved : null;
  });

  const tabChildren = $derived.by(
    (): Array<{
      id: string;
      label: string;
      kindLabel: string;
      index: number;
      locator: ComponentLocator;
    }> => {
      if (!node) {
        return [];
      }
      return tabChildComponents(node.tab).map((child, index) => ({
        id: child.id,
        label: componentDisplayLabel(child),
        kindLabel: catalogLabelOf(child.type),
        index,
        locator: {
          sectionId: locator.sectionId,
          componentId: locator.componentId,
          childPath: [{ kind: 'tab-child', tabId: node.tabId, id: child.id }],
        },
      }));
    },
  );
</script>

{#if node}
  <div class="tab-editor" data-testid="inspector-tab-item-editor">
    <div class="order-bar">
      <div class="order-copy">
        <span class="order-badge">页签</span>
        <span class="order-pos">第 {node.index + 1} / {node.count} 个</span>
      </div>
      <div class="order-actions">
        <button
          type="button"
          class="icon-btn"
          aria-label="前移页签"
          disabled={busy || node.index <= 0}
          onclick={(): void => onMoveChild?.(locator, node.index - 1)}
        >↑</button>
        <button
          type="button"
          class="icon-btn"
          aria-label="后移页签"
          disabled={busy || node.index >= node.count - 1}
          onclick={(): void => onMoveChild?.(locator, node.index + 1)}
        >↓</button>
        {#if onDeleteChild && node.count > 1}
          <button
            type="button"
            class="icon-btn danger"
            aria-label="删除页签"
            disabled={busy}
            onclick={(): void => onDeleteChild?.(locator)}
          >删除</button>
        {/if}
      </div>
    </div>

    <div class="field-group">
      <span class="field-label">页签标题</span>
      <Input
        label="页签标题"
        value={typeof node.tab.label === 'string' ? node.tab.label : ''}
        placeholder={`页签 ${node.index + 1}`}
        disabled={busy}
        oncommit={(val): void =>
          onApplyDraft(editTabLabel(draft, rootLocatorOf(locator), node.index, val))}
      />
    </div>

    <div class="section-block">
      <h6 class="block-heading">页签内子组件（{tabChildren.length}）</h6>
      <div class="child-list">
        {#each tabChildren as child (child.id)}
          <div class="child-row">
            <button
              type="button"
              class="child-select"
              disabled={busy}
              onclick={(): void => onSelectLocator?.(child.locator)}
            >
              <b>{child.label}</b>
              <small>{child.kindLabel}</small>
            </button>
            {#if tabChildren.length > 1}
              <div class="child-moves">
                <button
                  type="button"
                  class="icon-btn"
                  aria-label={`上移 ${child.label}`}
                  disabled={busy || child.index <= 0}
                  onclick={(): void => onMoveChild?.(child.locator, child.index - 1)}
                >↑</button>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label={`下移 ${child.label}`}
                  disabled={busy || child.index >= tabChildren.length - 1}
                  onclick={(): void => onMoveChild?.(child.locator, child.index + 1)}
                >↓</button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .tab-editor {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .order-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 6px;
    background: #f6f7f9;
  }
  .order-copy {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .order-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: #eef4ff;
    color: #1476ff;
    font-size: 11px;
    font-weight: 500;
  }
  .order-pos {
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
  }
  .order-actions,
  .child-moves {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: none;
  }
  .icon-btn {
    height: 24px;
    min-width: 24px;
    padding: 0 6px;
    border: 1px solid #e2e5ea;
    border-radius: 4px;
    background: #ffffff;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .icon-btn:hover:not(:disabled) {
    background: #f0f2f5;
    color: var(--tv-color-text, #191919);
  }
  .icon-btn.danger:hover:not(:disabled) {
    border-color: #f3c4c4;
    background: #fff5f5;
    color: #c7000b;
  }
  .icon-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .field-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
  }
  .section-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .block-heading {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .child-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .child-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid #eceef2;
    border-radius: 6px;
    background: #fafbfc;
  }
  .child-select {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 0;
    border: 0;
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }
  .child-select b {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .child-select small {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
</style>
