<script lang="ts">
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import { VALUE_FORMAT_LABELS } from './schema-editor-labels';

  interface SeriesSummary {
    index: number;
    label: string;
    source: 'field' | 'constant';
    subtitle: string;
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

  let activeIndex = $state<number | null>(null);

  const CHOICE_LABELS: Record<string, string> = {
    ...VALUE_FORMAT_LABELS,
    field: '数据列',
    constant: '固定数值',
    CNY: '人民币（CNY）',
    USD: '美元（USD）',
  };

  const emptyControl = $derived(
    controls.find((c): boolean => c.target.kind === 'chart-empty') ?? null,
  );
  const canAddSeries = $derived(
    controls.some((c): boolean => c.target.kind === 'chart-series-add'),
  );

  const seriesList = $derived.by((): SeriesSummary[] => {
    const indices = new Set<number>();
    for (const c of controls) {
      if (c.target.kind === 'series-label') {
        indices.add(c.target.index);
      } else if (c.target.kind === 'chart-value' && c.target.scope === 'series') {
        indices.add(c.target.index);
      }
    }
    return [...indices]
      .sort((a, b): number => a - b)
      .map((index): SeriesSummary => {
        const labelCtrl = controls.find(
          (c): boolean => c.target.kind === 'series-label' && c.target.index === index,
        );
        const sourceCtrl = controls.find(
          (c): boolean =>
            c.target.kind === 'chart-value' &&
            c.target.scope === 'series' &&
            c.target.index === index &&
            c.target.key === 'source',
        );
        const bindingCtrl = controls.find(
          (c): boolean =>
            c.target.kind === 'chart-value' &&
            c.target.scope === 'series' &&
            c.target.index === index &&
            (c.target.key === 'binding' || c.target.key === 'value'),
        );
        const source = sourceCtrl?.value === 'constant' ? 'constant' : 'field';
        const rawLabel = typeof labelCtrl?.value === 'string' && labelCtrl.value ? labelCtrl.value : `系列 ${index + 1}`;
        let subtitle = source === 'constant' ? '固定数值' : '数据列';
        if (source === 'constant' && typeof bindingCtrl?.value === 'number') {
          subtitle = String(bindingCtrl.value);
        } else if (source === 'field' && typeof bindingCtrl?.value === 'string' && bindingCtrl.value) {
          subtitle = bindingCtrl.value;
        }
        return { index, label: rawLabel, source, subtitle };
      });
  });

  const activeControls = $derived.by((): PropertyControl[] => {
    if (activeIndex === null) {
      return [];
    }
    return controls.filter((c): boolean => {
      if (c.target.kind === 'series-label') {
        return c.target.index === activeIndex;
      }
      return c.target.kind === 'chart-value' && c.target.scope === 'series' && c.target.index === activeIndex;
    });
  });

  $effect((): void => {
    if (activeIndex !== null && !seriesList.some((s): boolean => s.index === activeIndex)) {
      activeIndex = null;
    }
  });

  function shortLabel(control: PropertyControl): string {
    if (control.target.kind === 'series-label') {
      return '名称';
    }
    if (control.target.kind !== 'chart-value') {
      return control.label;
    }
    const map: Record<string, string> = {
      source: '来源',
      binding: '字段',
      value: '固定值',
      format: '格式',
      unit: '单位',
      currency: '币种',
    };
    return map[control.target.key] ?? control.label;
  }

  function addConstantSeries(): void {
    if (busy) {
      return;
    }
    const nextIdx = seriesList.length;
    onEdit({ kind: 'chart-series-add', value: 'constant' });
    activeIndex = nextIdx;
  }

  function valueText(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }

  function isNumericValue(control: PropertyControl): boolean {
    return (
      control.target.kind === 'chart-value' &&
      control.target.key === 'value' &&
      (control.value === undefined || control.value === null || typeof control.value === 'number')
    );
  }
</script>

{#if activeIndex !== null}
  <div class="drill-view">
    <button
      type="button"
      class="drill-back"
      disabled={busy}
      onclick={(): void => {
        activeIndex = null;
      }}
    >
      <span>‹</span>
      <span>返回系列列表</span>
    </button>

    <div class="prop-rows">
      {#each activeControls as control (control.id)}
        <div class="prop-row">
          <span class="prop-label">{shortLabel(control)}</span>
          {#if control.target.kind === 'chart-value' && control.target.key === 'source'}
            <div class="seg" role="group" aria-label={control.label}>
              <button
                type="button"
                class:active={control.value !== 'constant'}
                disabled={busy}
                onclick={(): ReturnType<typeof onEdit> => onEdit({ ...control.target, value: 'field' })}
              >数据列</button>
              <button
                type="button"
                class:active={control.value === 'constant'}
                disabled={busy}
                onclick={(): ReturnType<typeof onEdit> => onEdit({ ...control.target, value: 'constant' })}
              >固定值</button>
            </div>
          {:else if control.kind === 'choice'}
            <Select
              label={control.label}
              disabled={busy}
              value={control.value === undefined ? '' : String(control.value)}
              options={[
                { value: '', label: '默认' },
                ...(control.choices ?? []).map((choice): { value: string; label: string } => ({
                  value: choice,
                  label: CHOICE_LABELS[choice] ?? choice,
                })),
              ]}
              onchange={(val): ReturnType<typeof onEdit> =>
                onEdit({ ...control.target, value: val === '' ? undefined : val })}
            />
          {:else if isNumericValue(control)}
            <Input
              label={control.label}
              type="number"
              disabled={busy}
              value={valueText(control.value)}
              oncommit={(val): ReturnType<typeof onEdit> =>
                onEdit({ ...control.target, value: val.trim() === '' ? undefined : Number(val) })}
            />
          {:else if control.kind === 'json'}
            <span class="readonly-hint">已配置高级绑定</span>
          {:else}
            <Input
              label={control.label}
              disabled={busy}
              value={valueText(control.value)}
              oncommit={(val): ReturnType<typeof onEdit> => onEdit({ ...control.target, value: val })}
            />
          {/if}
        </div>
      {/each}
    </div>
  </div>
{:else}
  <div class="series-panel">
    <div class="section-head">
      <span>数据系列（{seriesList.length}）</span>
      {#if canAddSeries}
        <button type="button" class="add-btn" disabled={busy} onclick={addConstantSeries}>
          + 参考线
        </button>
      {/if}
    </div>

    <div class="drill-list" role="list" aria-label="图表系列列表">
      {#each seriesList as item (item.index)}
        <button
          type="button"
          class="drill-row"
          disabled={busy}
          onclick={(): void => {
            activeIndex = item.index;
          }}
        >
          <span class="row-title">{item.label}</span>
          <span class="row-meta">{item.subtitle} ›</span>
        </button>
      {/each}
    </div>

    {#if emptyControl}
      <div class="prop-row empty-switch">
        <span class="prop-label">无数据时显示常量</span>
        <div class="row-end">
          <Switch
            label={emptyControl.label}
            value={emptyControl.value === true}
            disabled={busy}
            onchange={(checked): ReturnType<typeof onEdit> =>
              onEdit({ ...emptyControl.target, value: checked })}
          />
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .series-panel,
  .drill-view {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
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
  .empty-switch {
    grid-template-columns: minmax(0, 1fr) auto;
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .prop-label {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .row-end {
    display: flex;
    justify-content: flex-end;
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: rgba(25, 25, 25, 0.05);
  }
  .seg button {
    height: 26px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
  }
  .seg button.active {
    background: var(--surface, #ffffff);
    color: var(--tv-color-text, #191919);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .readonly-hint {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
</style>
