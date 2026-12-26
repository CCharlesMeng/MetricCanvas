<script lang="ts">
  import { Input } from '@metriccanvas/ui';
  import CollectionEditor from './CollectionEditor.svelte';
  import type { CollectionItemSummary } from './collection-editor-helpers';
  import { moveMetricRow } from './collection-mutations';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from './document-edit';
  import type { PropertyControl, PropertyEdit } from './property-edit';

  interface MetricRowEntry {
    key: string;
    rows: 'rows' | 'secondaryRows';
    index: number;
    title: string;
    badge: string;
  }

  const {
    controls,
    draft = null,
    locator = null,
    busy = false,
    onEdit,
    onApplyDraft,
  }: {
    controls: PropertyControl[];
    draft?: CanvasAuthoringDraft | null;
    locator?: ComponentLocator | null;
    busy?: boolean;
    onEdit: (edit: PropertyEdit) => string | void;
    onApplyDraft?: (result: DocumentEditResult) => void;
  } = $props();

  let activeKey = $state<string | null>(null);

  const rowEntries = $derived.by((): MetricRowEntry[] => {
    const seen = new Map<string, MetricRowEntry>();
    for (const c of controls) {
      if (c.target.kind !== 'metric-row') {
        continue;
      }
      const key = `${c.target.rows}:${c.target.index}`;
      const existing = seen.get(key);
      if (!existing) {
        const prefix = c.target.rows === 'rows' ? '主指标' : '次指标';
        seen.set(key, {
          key,
          rows: c.target.rows,
          index: c.target.index,
          title:
            c.target.field === 'label' && typeof c.value === 'string' && c.value
              ? c.value
              : `${prefix} ${c.target.index + 1}`,
          badge: prefix,
        });
        continue;
      }
      if (c.target.field === 'label' && typeof c.value === 'string' && c.value) {
        existing.title = c.value;
      }
    }
    return [...seen.values()];
  });

  const collectionItems = $derived.by((): CollectionItemSummary[] => {
    const primaryCount = rowEntries.filter((entry): boolean => entry.rows === 'rows').length;
    const total = rowEntries.length;
    return rowEntries.map(
      (entry): CollectionItemSummary => ({
        key: entry.key,
        title: entry.title,
        meta: entry.badge,
        groupStart: entry.rows === 'rows' ? 0 : primaryCount,
        groupEnd: entry.rows === 'rows' ? primaryCount : total,
      }),
    );
  });

  const canReorder = $derived(Boolean(draft && locator && onApplyDraft));

  const activeEntry = $derived(
    activeKey ? (rowEntries.find((item): boolean => item.key === activeKey) ?? null) : null,
  );

  const activeControls = $derived(
    activeEntry
      ? controls.filter(
          (c): boolean =>
            c.target.kind === 'metric-row' &&
            c.target.rows === activeEntry.rows &&
            c.target.index === activeEntry.index,
        )
      : [],
  );

  $effect((): void => {
    if (activeKey && !activeEntry) {
      activeKey = null;
    }
  });

  function handleReorder(fromIndex: number, toIndex: number): void {
    if (!draft || !locator || !onApplyDraft) {
      return;
    }
    const fromEntry = rowEntries[fromIndex];
    const toEntry = rowEntries[toIndex];
    if (!fromEntry || !toEntry || fromEntry.rows !== toEntry.rows) {
      return;
    }
    onApplyDraft(moveMetricRow(draft, locator, fromEntry.rows, fromEntry.index, toEntry.index));
  }

  function fieldLabel(control: PropertyControl): string {
    if (control.target.kind !== 'metric-row') {
      return control.label;
    }
    const labels: Record<'label' | 'context' | 'unit', string> = {
      label: '行说明',
      context: '上下文',
      unit: '单位',
    };
    return labels[control.target.field];
  }

  function textOf(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }
</script>

{#if rowEntries.length > 0}
  <CollectionEditor
    heading="指标行"
    listAriaLabel="指标行列表"
    listRole="list"
    backLabel="指标行"
    items={collectionItems}
    {activeKey}
    {busy}
    fieldBinding="metricCard.rows"
    onSelect={(key): void => {
      activeKey = key;
    }}
    onReorder={canReorder ? handleReorder : undefined}
  >
    {#snippet detail()}
      <div class="prop-rows">
        {#each activeControls as control (control.id)}
          <div class="field-group">
            <span class="field-label">{fieldLabel(control)}</span>
            <Input
              label={control.label}
              value={textOf(control.value)}
              disabled={busy}
              oncommit={(val): ReturnType<typeof onEdit> =>
                onEdit({ ...control.target, value: val })}
            />
          </div>
        {/each}
      </div>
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
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
</style>
