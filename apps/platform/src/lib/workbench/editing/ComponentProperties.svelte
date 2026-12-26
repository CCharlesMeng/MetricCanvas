<script lang="ts">
  import { Alert, Input, Select, Switch, Textarea } from '@metriccanvas/ui';
  import ConditionProperties from './ConditionProperties.svelte';
  import type { ConditionFilter } from './condition-editor';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import { VALUE_FORMAT_LABELS } from './schema-editor-labels';

  const {
    componentType,
    controls,
    filters = [],
    busy = false,
    hideTableColumns = false,
    hideConditions = false,
    hideChartSeries = false,
    hideMetricRows = false,
    hideTablePinned = false,
    onEdit,
  }: {
    componentType?: string;
    controls: PropertyControl[];
    filters?: ConditionFilter[];
    busy?: boolean;
    hideTableColumns?: boolean;
    hideConditions?: boolean;
    hideChartSeries?: boolean;
    hideMetricRows?: boolean;
    hideTablePinned?: boolean;
    onEdit: (edit: PropertyEdit) => string | void;
  } = $props();

  const CHOICE_LABELS: Record<string, string> = {
    ...VALUE_FORMAT_LABELS,
    content: '按内容自适应',
    container: '铺满容器宽度',
    left: '左侧',
    right: '右侧',
    field: '数据列',
    constant: '固定数值',
    CNY: '人民币（CNY）',
    USD: '美元（USD）',
  };

  const valueText = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';

  const isSimpleNumericConstant = (control: PropertyControl): boolean =>
    control.kind === 'json' &&
    control.target.kind === 'chart-value' &&
    control.target.key === 'value' &&
    (control.value === undefined || control.value === null || typeof control.value === 'number');

  function jsonSummary(control: PropertyControl): string {
    if (control.value === undefined || control.value === null) {
      return '未配置';
    }
    if (control.target.kind === 'table-pinned') {
      return '已配置置顶汇总行绑定';
    }
    if (control.target.kind === 'chart-value' && control.target.key === 'binding') {
      const obj = control.value as Record<string, unknown>;
      return typeof obj.field === 'string' ? `已绑定字段「${obj.field}」` : '已配置高级字段绑定';
    }
    return '已配置高级规则';
  }

  function isHiddenControl(control: PropertyControl): boolean {
    if (control.target.kind === 'presentation') {
      return true;
    }
    if (hideTableColumns && control.target.kind === 'table-column') {
      return true;
    }
    if (hideTablePinned && control.target.kind === 'table-pinned') {
      return true;
    }
    if (hideMetricRows && control.target.kind === 'metric-row') {
      return true;
    }
    const isChartSeriesControl =
      control.target.kind === 'series-label' ||
      control.target.kind === 'chart-series-add' ||
      control.target.kind === 'chart-empty' ||
      control.target.kind === 'chart-value';
    if (hideChartSeries && isChartSeriesControl) {
      return true;
    }
    return false;
  }

  const fields = $derived(controls.filter((control): boolean => !isHiddenControl(control)));
  const conditions = $derived(
    controls.filter((control): boolean => control.target.kind === 'presentation'),
  );
  let conditionError = $state('');

  function chartValueBindingKey(key: string): string | null {
    if (key === 'binding') {
      return 'valueField';
    }
    const isDirectChartValueKey =
      key === 'value' || key === 'format' || key === 'unit' || key === 'currency';
    if (isDirectChartValueKey) {
      return key;
    }
    return null;
  }

  function fieldBindingFor(control: PropertyControl): string | undefined {
    if (!componentType) {
      return undefined;
    }
    switch (control.target.kind) {
      case 'property':
        return `${componentType}.${control.target.name}`;
      case 'chart-empty':
        return `${componentType}.emptyBehavior`;
      case 'table-pinned':
        return `${componentType}.pinnedTop`;
      case 'report-export':
        return `${componentType}.exportButtons`;
      case 'chart-value': {
        if (control.target.scope === 'series') {
          return `${componentType}.series`;
        }
        const key = chartValueBindingKey(control.target.key);
        return key ? `${componentType}.${key}` : undefined;
      }
      case 'series-label':
        return `${componentType}.series`;
      case 'table-column':
        return `${componentType}.columns`;
      case 'metric-row':
        return `${componentType}.${control.target.rows}`;
      default:
        return undefined;
    }
  }

  function parseNonJsonControlValue(control: PropertyControl, raw: string): unknown {
    if (control.kind === 'number') {
      return raw.trim() === '' ? undefined : Number(raw);
    }
    if (control.kind === 'choice') {
      return raw === '' ? undefined : raw;
    }
    if (control.kind === 'tags') {
      return raw
        .split('\n')
        .map((item): string => item.trim())
        .filter(Boolean);
    }
    return raw;
  }

  function submit(control: PropertyControl, raw: string): void {
    if (control.kind !== 'json') {
      onEdit({ ...control.target, value: parseNonJsonControlValue(control, raw) });
      return;
    }
    try {
      const value: unknown = raw.trim() ? JSON.parse(raw) : undefined;
      conditionError = '';
      onEdit({ ...control.target, value });
    } catch {
      conditionError = '输入格式有误，原值未修改。';
    }
  }
</script>

{#if fields.length}
  <section class="prop-section" aria-label="展示属性">
    {#each fields as control (control.id)}
      {@const binding = fieldBindingFor(control)}
      {#if control.kind === 'boolean'}
        <div class="switch-row" data-field-binding={binding}>
          <span class="field-label">{control.label}</span>
          <Switch
            label={control.label}
            value={control.value === true}
            disabled={busy}
            onchange={(checked): ReturnType<typeof onEdit> =>
              onEdit({ ...control.target, value: checked })}
          />
        </div>
      {:else if control.kind === 'tags' || (control.kind === 'json' && !isSimpleNumericConstant(control))}
        <div class="field-group" data-field-binding={binding}>
          <span class="field-label">{control.label}</span>
          {#if control.kind === 'json'}
            <details class="advanced-json">
              <summary>{jsonSummary(control)} · 高级配置</summary>
              <div class="advanced-json-body">
                <Textarea
                  label={control.label}
                  disabled={busy}
                  value={control.value === undefined ? '' : JSON.stringify(control.value, null, 2)}
                  oncommit={(value): void => submit(control, value)}
                />
              </div>
            </details>
          {:else}
            <Textarea
              label={control.label}
              disabled={busy}
              value={Array.isArray(control.value) ? control.value.map(valueText).join('\n') : ''}
              oncommit={(value): void => submit(control, value)}
            />
          {/if}
        </div>
      {:else}
        <div class="field-group" data-field-binding={binding}>
          <span class="field-label">{control.label}</span>
          <div class="prop-control">
            {#if control.kind === 'choice'}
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
                onchange={(value): void => submit(control, value)}
              />
            {:else if isSimpleNumericConstant(control)}
              <Input
                label={control.label}
                type="number"
                disabled={busy}
                value={valueText(control.value)}
                oncommit={(value): ReturnType<typeof onEdit> =>
                  onEdit({ ...control.target, value: value.trim() === '' ? undefined : Number(value) })}
              />
            {:else}
              <Input
                label={control.label}
                type={control.kind === 'number' ? 'number' : 'text'}
                disabled={busy}
                value={valueText(control.value)}
                oncommit={(value): void => submit(control, value)}
              />
            {/if}
            {#if control.value &&
              typeof control.value === 'object' &&
              (!Array.isArray(control.value) ||
                control.value.some((item: unknown): unknown => item && typeof item === 'object'))}
              <small>包含动态引用，编辑后将转为固定文字。</small>
            {/if}
          </div>
        </div>
      {/if}
    {/each}
    {#if conditionError}<Alert type="error" compact role="alert">{conditionError}</Alert>{/if}
  </section>
{/if}

{#if !hideConditions}
  <ConditionProperties controls={conditions} {filters} {busy} {onEdit} />
{/if}

<style>
  .prop-section {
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
  .prop-control {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  small {
    color: var(--tv-color-text-weaken, #808080);
    font-size: 11px;
  }
  .advanced-json {
    padding: 6px 8px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: 6px;
    background: var(--tv-color-bg, #f5f5f5);
  }
  .advanced-json summary {
    cursor: pointer;
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
    user-select: none;
  }
  .advanced-json-body {
    margin-top: 8px;
  }
</style>
