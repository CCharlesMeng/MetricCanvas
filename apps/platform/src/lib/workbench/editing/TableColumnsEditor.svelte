<script lang="ts">
  import { onMount } from 'svelte';
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import { usePlatformServices } from '../../integration/services';
  import type { CanvasAuthoringDraft, ComponentLocator, DocumentEditResult } from './document-edit';
  import {
    editTableColumn,
    moveTableColumn,
    type TableColumnInteractionPatch,
  } from './schema-editor';

  interface LeafColEntry {
    indices: number[];
    topIndex: number;
    canReorder: boolean;
    title: string;
    width?: number;
    align?: 'left' | 'right';
    fixed?: 'left' | 'right';
    sortable: boolean;
    clickMode: 'none' | 'filter' | 'navigate';
    filterId: string;
    targetPageId: string;
  }

  let {
    draft,
    locator,
    busy = false,
    onApplyDraft,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
  } = $props();

  const services = usePlatformServices();
  let selectedIdx = $state(0);
  let targetPages = $state<Array<{ value: string; label: string }>>([]);

  const asObj = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  onMount((): (() => void) => {
    const controller = new AbortController();
    void services.pageAssets
      .list({ page: 1, pageSize: 50 }, controller.signal)
      .then((res): void => {
        if (controller.signal.aborted) {
          return;
        }
        targetPages = res.items.map((item): { value: string; label: string } => ({
          value: item.pageId,
          label: item.description ? `${item.pageId} · ${item.description.slice(0, 18)}` : item.pageId,
        }));
      })
      .catch((): void => {
        /* Target page directory is optional; fallback keeps current selection editable. */
      });
    return (): void => controller.abort();
  });

  const pageFilters = $derived.by((): Array<{ value: string; label: string }> => {
    const raw = (draft.canvasDocument as Record<string, unknown>).filters;
    return (Array.isArray(raw) ? raw : [])
      .map(asObj)
      .filter((f): f is Record<string, unknown> => f !== null && typeof f.id === 'string')
      .map((f): { value: string; label: string } => ({
        value: String(f.id),
        label: typeof f.label === 'string' && f.label ? f.label : String(f.id),
      }));
  });

  function readClickInfo(
    col: Record<string, unknown>,
  ): Pick<LeafColEntry, 'clickMode' | 'filterId' | 'targetPageId'> {
    const sel = asObj(col.selection);
    const writes = asObj(sel?.writes);
    const filterId = writes && Object.keys(writes)[0];
    if (typeof filterId === 'string') {
      return { clickMode: 'filter', filterId, targetPageId: '' };
    }
    const nav = asObj(col.navigate);
    if (typeof nav?.href === 'string' && nav.href) {
      const pageId = nav.href.replace(/^\/pages\//, '');
      return { clickMode: 'navigate', filterId: '', targetPageId: pageId };
    }
    return {
      clickMode: 'none',
      filterId: pageFilters[0]?.value ?? '',
      targetPageId: targetPages[0]?.value ?? '',
    };
  }

  const columns = $derived.by((): LeafColEntry[] => {
    const sections = Array.isArray(draft.canvasDocument.sections)
      ? draft.canvasDocument.sections
      : [];
    const section = sections.map(asObj).find((s): boolean => s?.id === locator.sectionId);
    const comps = Array.isArray(section?.components) ? section.components : [];
    const comp = comps.map(asObj).find((c): boolean => c?.id === locator.componentId);
    const rawCols = asObj(comp?.props)?.columns;
    const list: LeafColEntry[] = [];
    const visit = (items: unknown, prefix: number[]): void => {
      if (!Array.isArray(items)) {
        return;
      }
      items.forEach((raw, idx): void => {
        const col = asObj(raw);
        if (!col) {
          return;
        }
        const indices = [...prefix, idx];
        if (col.kind === 'group') {
          visit(col.children, indices);
          return;
        }
        const fieldName =
          typeof col.field === 'string' ? col.field : String(asObj(col.field)?.field ?? '');
        const click = readClickInfo(col);
        list.push({
          indices,
          topIndex: prefix[0] ?? idx,
          canReorder: indices.length === 1,
          title:
            typeof col.title === 'string' && col.title
              ? col.title
              : fieldName || `列 ${list.length + 1}`,
          width: typeof col.width === 'number' ? col.width : undefined,
          align: col.align === 'left' || col.align === 'right' ? col.align : undefined,
          fixed: col.fixed === 'left' || col.fixed === 'right' ? col.fixed : undefined,
          sortable: col.sortable === true,
          ...click,
        });
      });
    };
    visit(rawCols, []);
    return list;
  });

  const topColumnCount = $derived.by((): number => {
    const sections = Array.isArray(draft.canvasDocument.sections)
      ? draft.canvasDocument.sections
      : [];
    const section = sections.map(asObj).find((s): boolean => s?.id === locator.sectionId);
    const comps = Array.isArray(section?.components) ? section.components : [];
    const comp = comps.map(asObj).find((c): boolean => c?.id === locator.componentId);
    const rawCols = asObj(comp?.props)?.columns;
    return Array.isArray(rawCols) ? rawCols.length : 0;
  });

  const activeCol = $derived(columns[Math.min(selectedIdx, Math.max(0, columns.length - 1))] ?? null);

  function patchColumn(patch: TableColumnInteractionPatch): void {
    if (!activeCol || busy) {
      return;
    }
    onApplyDraft(editTableColumn(draft, locator, activeCol.indices, patch));
  }

  function reorder(col: LeafColEntry, delta: -1 | 1): void {
    if (!col.canReorder || busy) {
      return;
    }
    const to = col.topIndex + delta;
    if (to < 0 || to >= topColumnCount) {
      return;
    }
    const res = moveTableColumn(draft, locator, col.topIndex, to);
    onApplyDraft(res);
    if (res.ok) {
      selectedIdx = Math.max(0, Math.min(columns.length - 1, selectedIdx + delta));
    }
  }
</script>

{#if columns.length > 0}
  <div class="col-editor">
    <div class="col-list" role="listbox" aria-label="表格列列表">
      {#each columns as col, idx (col.indices.join('-'))}
        <div
          class="col-row"
          class:active={activeCol && activeCol.indices.join('-') === col.indices.join('-')}
          role="option"
          tabindex="0"
          aria-selected={activeCol?.indices.join('-') === col.indices.join('-')}
          onclick={(): number => (selectedIdx = idx)}
          onkeydown={(e): void => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectedIdx = idx;
            }
          }}
        >
          <span class="col-name">{col.title}</span>
          {#if col.clickMode !== 'none'}
            <span class="col-tag">{col.clickMode === 'filter' ? '筛选' : '跳转'}</span>
          {/if}
          {#if col.canReorder}
            <span class="col-moves">
              <button
                type="button"
                class="move-btn"
                aria-label={`上移 ${col.title}`}
                disabled={busy || col.topIndex === 0}
                onclick={(e): void => {
                  e.stopPropagation();
                  reorder(col, -1);
                }}>↑</button>
              <button
                type="button"
                class="move-btn"
                aria-label={`下移 ${col.title}`}
                disabled={busy || col.topIndex >= topColumnCount - 1}
                onclick={(e): void => {
                  e.stopPropagation();
                  reorder(col, 1);
                }}>↓</button>
            </span>
          {/if}
        </div>
      {/each}
    </div>

    {#if activeCol}
      <div class="col-detail">
        <div class="detail-head">{activeCol.title}</div>
        <div class="detail-field">
          <span>列名</span>
          <Input
            label="列名"
            value={activeCol.title}
            disabled={busy}
            oncommit={(v): void => patchColumn({ title: v })}
          />
        </div>
        <div class="detail-grid">
          <div class="detail-field">
            <span>列宽（px）</span>
            <Input
              label="列宽"
              type="number"
              value={activeCol.width === undefined ? '' : String(activeCol.width)}
              disabled={busy}
              oncommit={(v): void => patchColumn({ width: v.trim() ? Number(v) : undefined })}
            />
          </div>
          <div class="detail-field">
            <span>对齐</span>
            <Select
              label="对齐"
              value={activeCol.align ?? ''}
              disabled={busy}
              options={[
                { value: '', label: '默认' },
                { value: 'left', label: '左对齐' },
                { value: 'right', label: '右对齐' },
              ]}
              onchange={(v): void => patchColumn({ align: (v || undefined) as 'left' | 'right' | undefined })}
            />
          </div>
        </div>
        <div class="detail-field">
          <span>固定列</span>
          <Select
            label="固定列"
            value={activeCol.fixed ?? ''}
            disabled={busy}
            options={[
              { value: '', label: '不固定' },
              { value: 'left', label: '固定左侧' },
              { value: 'right', label: '固定右侧' },
            ]}
            onchange={(v): void => patchColumn({ fixed: (v || undefined) as 'left' | 'right' | undefined })}
          />
        </div>
        <div class="switch-row">
          <span>点击表头排序</span>
          <Switch
            label="点击表头排序"
            value={activeCol.sortable}
            disabled={busy}
            onchange={(checked): void => patchColumn({ sortable: checked })}
          />
        </div>
        <div class="detail-field click-block">
          <span>点击此列单元格</span>
          <Select
            label="点击此列单元格"
            value={activeCol.clickMode}
            disabled={busy}
            options={[
              { value: 'none', label: '无动作' },
              ...(pageFilters.length ? [{ value: 'filter', label: '联动筛选本页' }] : []),
              { value: 'navigate', label: '跳转目标页面' },
            ]}
            onchange={(mode): void => {
              if (mode === 'filter') {
                patchColumn({ clickMode: 'filter', filterId: activeCol.filterId || pageFilters[0]?.value });
              } else if (mode === 'navigate') {
                patchColumn({ clickMode: 'navigate', targetPageId: activeCol.targetPageId || targetPages[0]?.value || '' });
              } else {
                patchColumn({ clickMode: 'none' });
              }
            }}
          />
          {#if activeCol.clickMode === 'filter' && pageFilters.length > 0}
            <Select
              label="写入筛选条件"
              value={activeCol.filterId}
              disabled={busy}
              options={pageFilters}
              onchange={(fid): void => patchColumn({ clickMode: 'filter', filterId: fid })}
            />
          {:else if activeCol.clickMode === 'navigate'}
            {#if targetPages.length > 0}
              <Select
                label="目标页面"
                value={activeCol.targetPageId}
                disabled={busy}
                options={targetPages}
                onchange={(pid): void => patchColumn({ clickMode: 'navigate', targetPageId: pid })}
              />
            {:else}
              <Input
                label="目标页面 ID"
                value={activeCol.targetPageId}
                disabled={busy}
                oncommit={(pid): void => patchColumn({ clickMode: 'navigate', targetPageId: pid })}
              />
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .col-editor {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .col-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 176px;
    overflow-y: auto;
  }
  .col-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg-3, #ffffff);
    cursor: pointer;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .col-row.active {
    border-color: var(--tv-color-bg-active-control, #1476ff);
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
  }
  .col-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--tv-color-text, #191919);
  }
  .col-tag {
    flex: none;
    padding: 1px 5px;
    border-radius: var(--tv-border-radius-xs, 2px);
    background: var(--tv-color-info-bg-light, #deecff);
    color: var(--tv-color-bg-active-control, #1476ff);
    font-size: 11px;
  }
  .col-moves {
    display: inline-flex;
    gap: 2px;
    flex: none;
  }
  .move-btn {
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    cursor: pointer;
    padding: 0;
    font-size: 12px;
  }
  .move-btn:hover:not(:disabled) {
    background: var(--tv-color-bg-disabled, #f0f0f0);
    color: var(--tv-color-text, #191919);
  }
  .move-btn:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
  .col-detail {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    background: var(--tv-color-bg, #f5f5f5);
  }
  .detail-head {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .detail-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .detail-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text, #191919);
  }
  .click-block {
    padding-top: 8px;
    border-top: 1px solid var(--tv-color-border-disabled, #dbdbdb);
    gap: 6px;
  }
</style>
