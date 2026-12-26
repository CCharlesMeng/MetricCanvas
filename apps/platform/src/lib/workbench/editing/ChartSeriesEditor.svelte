<script lang="ts">
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import CollectionEditor from './CollectionEditor.svelte';
  import type { CollectionItemSummary } from './collection-editor-helpers';
  import { deleteChartSeries, moveChartSeries } from './collection-mutations';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from './document-edit';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import { VALUE_FORMAT_LABELS } from './schema-editor-labels';

  interface SeriesSummary {
    index: number;
    label: string;
    source: 'field' | 'constant';
    subtitle: string;
  }

  const {
    componentType = 'barChart',
    controls,
    draft = null,
    locator = null,
    busy = false,
    onEdit,
    onApplyDraft,
  }: {
    componentType?: string;
    controls: PropertyControl[];
    draft?: CanvasAuthoringDraft | null;
    locator?: ComponentLocator | null;
    busy?: boolean;
    onEdit: (edit: PropertyEdit) => string | void;
    onApplyDraft?: (result: DocumentEditResult) => void;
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
  const canMutateCollection = $derived(Boolean(draft && locator && onApplyDraft));

  function buildSeriesSummary(index: number): SeriesSummary {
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
    const rawLabel =
      typeof labelCtrl?.value === 'string' && labelCtrl.value
        ? labelCtrl.value
        : `系列 ${index + 1}`;
    const resolveSubtitle = (): string => {
      if (source === 'constant' && typeof bindingCtrl?.value === 'number') {
        return String(bindingCtrl.value);
      }
      if (source === 'field' && typeof bindingCtrl?.value === 'string' && bindingCtrl.value) {
        return bindingCtrl.value;
      }
      return source === 'constant' ? '固定数值' : '数据列';
    };
    const subtitle = resolveSubtitle();
    return { index, label: rawLabel, source, subtitle };
  }

  const seriesList = $derived.by((): SeriesSummary[] => {
    const indices = new Set<number>();
    for (const c of controls) {
      if (c.target.kind === 'series-label') {
        indices.add(c.target.index);
        continue;
      }
      if (c.target.kind === 'chart-value' && c.target.scope === 'series') {
        indices.add(c.target.index);
      }
    }
    return [...indices].sort((a, b): number => a - b).map(buildSeriesSummary);
  });

  const collectionItems = $derived(
    seriesList.map(
      (item): CollectionItemSummary => ({
        key: String(item.index),
        title: item.label,
        meta: item.subtitle,
      }),
    ),
  );

  const activeControls = $derived.by((): PropertyControl[] => {
    if (activeIndex === null) {
      return [];
    }
    return controls.filter((c): boolean => {
      if (c.target.kind === 'series-label') {
        return c.target.index === activeIndex;
      }
      return (
        c.target.kind === 'chart-value' &&
        c.target.scope === 'series' &&
        c.target.index === activeIndex
      );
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

  function handleReorder(fromIndex: number, toIndex: number): void {
    if (!draft || !locator || !onApplyDraft) {
      return;
    }
    const fromSeries = seriesList[fromIndex];
    const toSeries = seriesList[toIndex];
    if (!fromSeries || !toSeries) {
      return;
    }
    onApplyDraft(moveChartSeries(draft, locator, fromSeries.index, toSeries.index));
  }

  function handleDelete(index: number): void {
    if (!draft || !locator || !onApplyDraft) {
      return;
    }
    const target = seriesList[index];
    if (!target) {
      return;
    }
    onApplyDraft(deleteChartSeries(draft, locator, target.index));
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

<CollectionEditor
  heading="数据系列"
  listAriaLabel="图表系列列表"
  backLabel="系列列表"
  items={collectionItems}
  activeKey={activeIndex === null ? null : String(activeIndex)}
  minItems={1}
  {busy}
  fieldBinding={`${componentType}.series`}
  addLabel={canAddSeries ? '参考线' : undefined}
  onSelect={(key): void => {
    activeIndex = key === null ? null : Number(key);
  }}
  onAdd={canAddSeries ? addConstantSeries : undefined}
  onReorder={canMutateCollection ? handleReorder : undefined}
  onDelete={canMutateCollection ? handleDelete : undefined}
>
  {#snippet detail()}
    <div class="prop-rows">
      {#each activeControls as control (control.id)}
        <div class="field-group">
          <span class="field-label">{shortLabel(control)}</span>
          {#if control.target.kind === 'chart-value' && control.target.key === 'source'}
            <div class="seg" role="group" aria-label={control.label}>
              <button
                type="button"
                class:active={control.value !== 'constant'}
                disabled={busy}
                onclick={(): ReturnType<typeof onEdit> =>
                  onEdit({ ...control.target, value: 'field' })}
              >数据列</button>
              <button
                type="button"
                class:active={control.value === 'constant'}
                disabled={busy}
                onclick={(): ReturnType<typeof onEdit> =>
                  onEdit({ ...control.target, value: 'constant' })}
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
              oncommit={(val): ReturnType<typeof onEdit> =>
                onEdit({ ...control.target, value: val })}
            />
          {/if}
        </div>
      {/each}
    </div>
  {/snippet}

  {#snippet footer()}
    {#if emptyControl}
      <div class="switch-row" data-field-binding={`${componentType}.emptyBehavior`}>
        <span class="field-label">无数据时显示常量</span>
        <Switch
          label={emptyControl.label}
          value={emptyControl.value === true}
          disabled={busy}
          onchange={(checked): ReturnType<typeof onEdit> =>
            onEdit({ ...emptyControl.target, value: checked })}
        />
      </div>
    {/if}
  {/snippet}
</CollectionEditor>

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
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: #f2f3f5;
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
