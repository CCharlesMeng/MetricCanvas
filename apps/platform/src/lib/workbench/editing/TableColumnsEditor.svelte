<script lang="ts">
  import { onMount } from 'svelte';
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import { usePlatformServices } from '../../integration/services';
  import CollectionEditor from './CollectionEditor.svelte';
  import { locatorKey } from './child-locator';
  import type { CollectionItemSummary } from './collection-editor-helpers';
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
    key: string;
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
  let activeKey = $state<string | null>(null);
  let targetPages = $state<Array<{ value: string; label: string }>>([]);

  const asObj = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  onMount((): (() => void) => {
    const controller = new AbortController();
    void services.pageAssets
      .list({ page: 1, pageSize: 50, layout: 'dashboard' }, controller.signal)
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
          key: indices.join('-'),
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

  const columnSummaries = $derived(
    columns.map(
      (col): CollectionItemSummary => ({
        key: col.key,
        title: col.title,
        ...(col.clickMode !== 'none'
          ? { badge: col.clickMode === 'filter' ? '筛选' : '跳转' }
          : {}),
        canReorder: col.canReorder,
      }),
    ),
  );

  let previousLocatorKey = '';

  $effect((): void => {
    const key = locatorKey(locator);
    if (key !== previousLocatorKey) {
      activeKey = null;
    }
    previousLocatorKey = key;
  });

  $effect((): void => {
    if (activeKey !== null && !columns.some((col): boolean => col.key === activeKey)) {
      activeKey = null;
    }
  });

  function patchColumn(col: LeafColEntry, patch: TableColumnInteractionPatch): void {
    if (busy) {
      return;
    }
    onApplyDraft(editTableColumn(draft, locator, col.indices, patch));
  }

  function handleReorder(fromIndex: number, toIndex: number): void {
    const col = columns[fromIndex];
    if (!col || !col.canReorder || busy) {
      return;
    }
    const delta = toIndex > fromIndex ? 1 : -1;
    const targetTop = col.topIndex + delta;
    if (targetTop < 0 || targetTop >= topColumnCount) {
      return;
    }
    onApplyDraft(moveTableColumn(draft, locator, col.topIndex, targetTop));
  }

  function handleClickModeChange(col: LeafColEntry, mode: string): void {
    if (mode === 'filter') {
      patchColumn(col, {
        clickMode: 'filter',
        filterId: col.filterId || pageFilters[0]?.value,
      });
    } else if (mode === 'navigate') {
      patchColumn(col, {
        clickMode: 'navigate',
        targetPageId: col.targetPageId || targetPages[0]?.value || '',
      });
    } else {
      patchColumn(col, { clickMode: 'none' });
    }
  }
</script>

{#if columns.length > 0}
  <CollectionEditor
    heading="表格列"
    listAriaLabel="表格列列表"
    backLabel={`表格列（${columns.length}）`}
    items={columnSummaries}
    {activeKey}
    {busy}
    fieldBinding="table.columns"
    onSelect={(key): void => {
      activeKey = key;
    }}
    onReorder={handleReorder}
  >
    {#snippet detail(_item, index)}
      {@const activeCol = columns[index]}
      {#if activeCol}
        <div class="prop-rows">
          <div class="field-group">
            <span class="field-label">列标题</span>
            <Input
              label="列名"
              value={activeCol.title}
              disabled={busy}
              oncommit={(v): void => patchColumn(activeCol, { title: v })}
            />
          </div>
          <div class="field-group">
            <span class="field-label">列宽（px）</span>
            <Input
              label="列宽"
              type="number"
              value={activeCol.width === undefined ? '' : String(activeCol.width)}
              placeholder="自动"
              disabled={busy}
              oncommit={(v): void =>
                patchColumn(activeCol, { width: v.trim() ? Number(v) : undefined })}
            />
          </div>
          <div class="field-group">
            <span class="field-label">对齐方式</span>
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
                patchColumn(activeCol, { align: (v || undefined) as 'left' | 'right' | undefined })}
            />
          </div>
          <div class="field-group">
            <span class="field-label">固定列</span>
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
                patchColumn(activeCol, { fixed: (v || undefined) as 'left' | 'right' | undefined })}
            />
          </div>
          <div class="switch-row">
            <span class="field-label">点击表头排序</span>
            <Switch
              label="点击表头排序"
              value={activeCol.sortable}
              disabled={busy}
              onchange={(checked): void => patchColumn(activeCol, { sortable: checked })}
            />
          </div>
          <div class="field-group click-sep">
            <span class="field-label">点击单元格</span>
            <Select
              label="点击此列单元格"
              value={activeCol.clickMode}
              disabled={busy}
              options={[
                { value: 'none', label: '无动作' },
                ...(pageFilters.length ? [{ value: 'filter', label: '联动筛选本页' }] : []),
                { value: 'navigate', label: '跳转目标页面' },
              ]}
              onchange={(mode): void => handleClickModeChange(activeCol, mode)}
            />
          </div>
          {#if activeCol.clickMode === 'filter' && pageFilters.length > 0}
            <div class="field-group">
              <span class="field-label">写入筛选</span>
              <Select
                label="写入筛选条件"
                value={activeCol.filterId}
                disabled={busy}
                options={pageFilters}
                onchange={(fid): void =>
                  patchColumn(activeCol, { clickMode: 'filter', filterId: fid })}
              />
            </div>
          {:else if activeCol.clickMode === 'navigate'}
            <div class="field-group">
              <span class="field-label">目标页面</span>
              {#if targetPages.length > 0}
                <Select
                  label="目标页面"
                  value={activeCol.targetPageId}
                  disabled={busy}
                  options={targetPages}
                  onchange={(pid): void =>
                    patchColumn(activeCol, { clickMode: 'navigate', targetPageId: pid })}
                />
              {:else}
                <Input
                  label="目标页面 ID"
                  value={activeCol.targetPageId}
                  disabled={busy}
                  oncommit={(pid): void =>
                    patchColumn(activeCol, { clickMode: 'navigate', targetPageId: pid })}
                />
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    {/snippet}
  </CollectionEditor>
{/if}

<style>
  .prop-rows {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 30px;
  }
  .click-sep {
    margin-top: 2px;
    padding-top: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
</style>
