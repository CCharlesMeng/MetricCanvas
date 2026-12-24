<script lang="ts">
  import { Input, Select } from '@metriccanvas/ui';
  import CollectionEditor from './CollectionEditor.svelte';
  import { locatorKey } from './child-locator';
  import type { CollectionItemSummary } from './collection-editor-helpers';
  import { editKeyValueItem, moveKeyValueItem } from './collection-mutations';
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

  interface KeyValueItemEntry {
    key: string;
    index: number;
    label: string;
    field: string;
    unit: string;
    dynamicLabel: boolean;
    dynamicUnit: boolean;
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

  const entries = $derived.by((): KeyValueItemEntry[] => {
    const rawItems = readCanvasComponentProps(draft, locator)?.items;
    if (!Array.isArray(rawItems)) {
      return [];
    }
    return rawItems.map((raw: unknown, index): KeyValueItemEntry => {
      const rec = asObj(raw) ?? {};
      const field = extractDataFieldId(rec.field);
      return {
        key: String(index),
        index,
        label: typeof rec.label === 'string' ? rec.label : '',
        field,
        unit: typeof rec.unit === 'string' ? rec.unit : '',
        dynamicLabel: isDynamicObject(rec.label),
        dynamicUnit: isDynamicObject(rec.unit),
      };
    });
  });

  const summaries = $derived(
    entries.map(
      (entry): CollectionItemSummary => ({
        key: entry.key,
        title: entry.label || `条目 ${entry.index + 1}`,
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
    const options = fieldRows.map((row): { value: string; label: string } => ({
      value: row.fieldId,
      label: row.label || row.fieldId,
    }));
    if (currentField && !options.some((opt): boolean => opt.value === currentField)) {
      options.push({ value: currentField, label: `${currentField}（当前已绑定）` });
    }
    return options;
  }

  function handleReorder(fromIndex: number, toIndex: number): void {
    onApplyDraft(moveKeyValueItem(draft, locator, fromIndex, toIndex));
  }
</script>

{#if entries.length > 0}
  <CollectionEditor
    heading="键值对条目"
    listAriaLabel="键值对条目列表"
    backLabel="键值对条目"
    items={summaries}
    {activeKey}
    minItems={1}
    {busy}
    fieldBinding="keyValuePanel.items"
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
              <span class="field-label">条目标签</span>
              {#if entry.dynamicLabel}
                <span class="dynamic-pill">动态引用</span>
              {/if}
            </div>
            <Input
              label="条目标签"
              value={entry.label}
              placeholder={entry.dynamicLabel ? '包含动态引用，编辑后将转为固定文字' : '输入条目标签'}
              disabled={busy}
              oncommit={(val): void =>
                onApplyDraft(editKeyValueItem(draft, locator, entry.index, { label: val }))}
            />
            {#if entry.dynamicLabel}
              <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
            {/if}
          </div>

          <div class="field-group">
            <span class="field-label">绑定字段</span>
            {#if fieldOptions.length > 0}
              <Select
                label="绑定字段"
                value={entry.field}
                disabled={busy}
                options={fieldOptions}
                onchange={(val): void =>
                  onApplyDraft(editKeyValueItem(draft, locator, entry.index, { field: val }))}
              />
            {:else}
              <span class="empty-hint">当前数据源暂无可用字段</span>
            {/if}
          </div>

          <div class="field-group">
            <div class="field-head">
              <span class="field-label">单位</span>
              {#if entry.dynamicUnit}
                <span class="dynamic-pill">动态引用</span>
              {/if}
            </div>
            <Input
              label="单位"
              value={entry.unit}
              placeholder={entry.dynamicUnit ? '包含动态引用，编辑后将转为固定文字' : '选填'}
              disabled={busy}
              oncommit={(val): void =>
                onApplyDraft(editKeyValueItem(draft, locator, entry.index, { unit: val }))}
            />
            {#if entry.dynamicUnit}
              <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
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
