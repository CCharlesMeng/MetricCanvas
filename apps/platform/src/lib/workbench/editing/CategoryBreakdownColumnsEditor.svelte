<script lang="ts">
  import { Input, Select } from '@metriccanvas/ui';
  import CollectionEditor from './CollectionEditor.svelte';
  import { locatorKey } from './child-locator';
  import type { CollectionItemSummary } from './collection-editor-helpers';
  import { editCategoryBreakdownColumn, moveCategoryBreakdownColumn } from './collection-mutations';
  import { extractDataFieldId } from './control-compiler';
  import {
    readCanvasComponentProps,
    type CanvasAuthoringDraft,
    type ComponentLocator,
    type DocumentEditResult,
  } from './document-edit';

  interface FieldRowInfo {
    fieldId: string;
    label: string;
    role: string;
    type: string;
  }

  interface BreakdownColumnEntry {
    key: string;
    index: number;
    label: string;
    field: string;
    dynamicLabel: boolean;
  }

  const {
    draft,
    locator,
    fieldRows = [],
    busy = false,
    onApplyDraft,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    fieldRows?: FieldRowInfo[];
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
  } = $props();

  let activeKey = $state<string | null>(null);

  const asObj = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;

  const isDynamicObject = (value: unknown): boolean =>
    value !== null && typeof value === 'object';

  const fieldLabelMap = $derived(
    new Map(fieldRows.map((row): [string, string] => [row.fieldId, row.label || row.fieldId])),
  );

  const measureRows = $derived.by((): FieldRowInfo[] => {
    const measures = fieldRows.filter((row): boolean => row.role === 'measure');
    return measures.length > 0 ? measures : fieldRows;
  });

  const entries = $derived.by((): BreakdownColumnEntry[] => {
    const rawCols = readCanvasComponentProps(draft, locator)?.columns;
    if (!Array.isArray(rawCols)) {
      return [];
    }
    return rawCols.map((raw: unknown, index): BreakdownColumnEntry => {
      const rec = asObj(raw) ?? {};
      const field = extractDataFieldId(rec.field);
      return {
        key: String(index),
        index,
        label: typeof rec.label === 'string' ? rec.label : '',
        field,
        dynamicLabel: isDynamicObject(rec.label),
      };
    });
  });

  const summaries = $derived(
    entries.map(
      (entry): CollectionItemSummary => ({
        key: entry.key,
        title: entry.label || `度量列 ${entry.index + 1}`,
        meta: fieldLabelMap.get(entry.field) ?? entry.field,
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
    if (activeKey !== null && !entries.some((entry): boolean => entry.key === activeKey)) {
      activeKey = null;
    }
  });

  function fieldOptionsFor(currentField: string): Array<{ value: string; label: string }> {
    const options = measureRows.map((row): { value: string; label: string } => ({
      value: row.fieldId,
      label: row.label || row.fieldId,
    }));
    if (currentField && !options.some((opt): boolean => opt.value === currentField)) {
      options.push({
        value: currentField,
        label: fieldLabelMap.get(currentField) ?? `${currentField}（当前已绑定）`,
      });
    }
    return options;
  }

  function handleReorder(fromIndex: number, toIndex: number): void {
    onApplyDraft(moveCategoryBreakdownColumn(draft, locator, fromIndex, toIndex));
  }
</script>

{#if entries.length > 0}
  <CollectionEditor
    heading="度量列"
    listAriaLabel="分类明细度量列列表"
    backLabel="度量列"
    items={summaries}
    {activeKey}
    minItems={1}
    {busy}
    fieldBinding="categoryBreakdown.columns"
    onSelect={(key): void => {
      activeKey = key;
    }}
    onReorder={handleReorder}
  >
    {#snippet detail(_item, index)}
      {@const entry = entries[index]}
      {#if entry}
        {@const fieldOptions = fieldOptionsFor(entry.field)}
        <div class="prop-rows">
          <div class="field-group">
            <div class="field-head">
              <span class="field-label">列标题</span>
              {#if entry.dynamicLabel}
                <span class="dynamic-pill">动态引用</span>
              {/if}
            </div>
            <Input
              label="列标题"
              value={entry.label}
              placeholder={entry.dynamicLabel ? '包含动态引用，编辑后将转为固定文字' : '输入列标题'}
              disabled={busy}
              oncommit={(val): void =>
                onApplyDraft(editCategoryBreakdownColumn(draft, locator, entry.index, { label: val }))}
            />
            {#if entry.dynamicLabel}
              <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
            {/if}
          </div>

          <div class="field-group">
            <span class="field-label">度量字段</span>
            {#if fieldOptions.length > 0}
              <Select
                label="度量字段"
                value={entry.field}
                disabled={busy}
                options={fieldOptions}
                onchange={(val): void =>
                  onApplyDraft(editCategoryBreakdownColumn(draft, locator, entry.index, { field: val }))}
              />
            {:else}
              <span class="empty-hint">当前数据源暂无可用度量字段</span>
            {/if}
          </div>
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
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
  .dynamic-pill {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    background: #fff7e6;
    color: #ad6800;
    font-size: 11px;
    font-weight: 500;
    line-height: 16px;
  }
  .dynamic-note,
  .empty-hint {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.4;
  }
</style>
