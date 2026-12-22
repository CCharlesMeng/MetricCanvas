<script lang="ts">
  import { onMount } from 'svelte';
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import { usePlatformServices } from '../../integration/services';
  import {
    readCanvasComponentProps,
    type CanvasAuthoringDraft,
    type ComponentLocator,
    type DocumentEditResult,
  } from './document-edit';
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

  const {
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
  let selectedIdx = $state<number | null>(null);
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

  const rawCols = $derived(readCanvasComponentProps(draft, locator)?.columns);
  const columns = $derived.by((): LeafColEntry[] => {
    const list: LeafColEntry[] = [];
    const visit = (items: unknown, prefix: number[]): void => {
      if (!Array.isArray(items)) {
        return;
      }
      items.forEach((raw: unknown, idx): void => {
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

  const topColumnCount = $derived(Array.isArray(rawCols) ? rawCols.length : 0);

  const activeCol = $derived(
    selectedIdx !== null && selectedIdx < columns.length ? columns[selectedIdx] : null,
  );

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
    if (res.ok && selectedIdx !== null) {
      selectedIdx = Math.max(0, Math.min(columns.length - 1, selectedIdx + delta));
    }
  }
</script>

{#if columns.length > 0}
  {#if activeCol}
    <div class="col-detail-view">
      <button
        type="button"
        class="drill-back"
        disabled={busy}
        onclick={(): void => {
          selectedIdx = null;
        }}
      >
        <span>‹</span>
        <span>返回表格列（{columns.length}）</span>
      </button>

      <div class="prop-rows">
        <div class="prop-row">
          <span class="prop-label">列名</span>
          <Input
            label="列名"
            value={activeCol.title}
            disabled={busy}
            oncommit={(v): void => patchColumn({ title: v })}
          />
        </div>
        <div class="prop-row">
          <span class="prop-label">列宽（px）</span>
          <Input
            label="列宽"
            type="number"
            value={activeCol.width === undefined ? '' : String(activeCol.width)}
            placeholder="自动"
            disabled={busy}
            oncommit={(v): void => patchColumn({ width: v.trim() ? Number(v) : undefined })}
          />
        </div>
        <div class="prop-row">
          <span class="prop-label">对齐</span>
          <Select
            label="对齐"
            value={activeCol.align ?? ''}
            disabled={busy}
            options={[
              { value: '', label: '默认' },
              { value: 'left', label: '左对齐' },
              { value: 'right', label: '右对齐' },
            ]}
            onchange={(v): void =>
              patchColumn({ align: (v || undefined) as 'left' | 'right' | undefined })}
          />
        </div>
        <div class="prop-row">
          <span class="prop-label">固定列</span>
          <Select
            label="固定列"
            value={activeCol.fixed ?? ''}
            disabled={busy}
            options={[
              { value: '', label: '不固定' },
              { value: 'left', label: '固定左侧' },
              { value: 'right', label: '固定右侧' },
            ]}
            onchange={(v): void =>
              patchColumn({ fixed: (v || undefined) as 'left' | 'right' | undefined })}
          />
        </div>
        <div class="prop-row">
          <span class="prop-label">点击表头排序</span>
          <div class="row-end">
            <Switch
              label="点击表头排序"
              value={activeCol.sortable}
              disabled={busy}
              onchange={(checked): void => patchColumn({ sortable: checked })}
            />
          </div>
        </div>
        <div class="prop-row click-sep">
          <span class="prop-label">点击单元格</span>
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
                patchColumn({
                  clickMode: 'filter',
                  filterId: activeCol.filterId || pageFilters[0]?.value,
                });
              } else if (mode === 'navigate') {
                patchColumn({
                  clickMode: 'navigate',
                  targetPageId: activeCol.targetPageId || targetPages[0]?.value || '',
                });
              } else {
                patchColumn({ clickMode: 'none' });
              }
            }}
          />
        </div>
        {#if activeCol.clickMode === 'filter' && pageFilters.length > 0}
          <div class="prop-row">
            <span class="prop-label">写入筛选</span>
            <Select
              label="写入筛选条件"
              value={activeCol.filterId}
              disabled={busy}
              options={pageFilters}
              onchange={(fid): void => patchColumn({ clickMode: 'filter', filterId: fid })}
            />
          </div>
        {:else if activeCol.clickMode === 'navigate'}
          <div class="prop-row">
            <span class="prop-label">目标页面</span>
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
          </div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="col-editor">
      <div class="section-head">表格列（{columns.length}）</div>
      <div class="col-list" role="listbox" aria-label="表格列列表">
        {#each columns.entries() as [idx, col] (col.indices.join('-'))}
          <div
            class="col-row"
            role="option"
            tabindex="0"
            aria-selected="false"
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
            <span class="col-chevron" aria-hidden="true">›</span>
          </div>
        {/each}
      </div>
    </div>
  {/if}
{/if}

<style>
  .col-editor,
  .col-detail-view {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .col-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .col-row {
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
  .col-row:hover {
    background: rgba(25, 25, 25, 0.045);
  }
  .col-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--tv-color-text, #191919);
    font-weight: 500;
  }
  .col-tag {
    flex: none;
    font-size: 11px;
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .col-moves {
    display: inline-flex;
    gap: 1px;
    flex: none;
  }
  .move-btn {
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--tv-color-text-weaken, #808080);
    cursor: pointer;
    padding: 0;
    font-size: 12px;
  }
  .move-btn:hover:not(:disabled) {
    background: rgba(25, 25, 25, 0.08);
    color: var(--tv-color-text, #191919);
  }
  .move-btn:disabled {
    opacity: 0.28;
    cursor: not-allowed;
  }
  .col-chevron {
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
  .prop-rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .prop-row {
    display: grid;
    grid-template-columns: 78px minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    min-height: 30px;
  }
  .click-sep {
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .prop-label {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-end {
    display: flex;
    justify-content: flex-end;
  }
</style>
