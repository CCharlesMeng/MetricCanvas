<script lang="ts">
  import { Input } from '@metriccanvas/ui';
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
    busy = false,
    onEdit,
  }: {
    controls: PropertyControl[];
    busy?: boolean;
    onEdit: (edit: PropertyEdit) => string | void;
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
      } else if (c.target.field === 'label' && typeof c.value === 'string' && c.value) {
        existing.title = c.value;
      }
    }
    return [...seen.values()];
  });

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

{#if activeEntry}
  <div class="drill-view">
    <button
      type="button"
      class="drill-back"
      disabled={busy}
      onclick={(): void => {
        activeKey = null;
      }}
    >
      <span>‹</span>
      <span>返回指标行</span>
    </button>

    <div class="prop-rows">
      {#each activeControls as control (control.id)}
        <div class="prop-row">
          <span class="prop-label">{fieldLabel(control)}</span>
          <Input
            label={control.label}
            value={textOf(control.value)}
            disabled={busy}
            oncommit={(val): ReturnType<typeof onEdit> => onEdit({ ...control.target, value: val })}
          />
        </div>
      {/each}
    </div>
  </div>
{:else if rowEntries.length > 0}
  <div class="rows-panel">
    <div class="section-head">指标行（{rowEntries.length}）</div>
    <div class="drill-list" role="list" aria-label="指标行列表">
      {#each rowEntries as entry (entry.key)}
        <button
          type="button"
          class="drill-row"
          disabled={busy}
          onclick={(): void => {
            activeKey = entry.key;
          }}
        >
          <span class="row-title">{entry.title}</span>
          <span class="row-meta">{entry.badge} ›</span>
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .rows-panel,
  .drill-view {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .drill-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .drill-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 7px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--tv-color-text, #191919);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    text-align: left;
    cursor: pointer;
    transition: background 0.12s ease;
  }
  .drill-row:hover:not(:disabled) {
    background: rgba(25, 25, 25, 0.045);
  }
  .row-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  .row-meta {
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
  .prop-label {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
</style>
