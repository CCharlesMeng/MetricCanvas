<script lang="ts">
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import {
    findPageFilter,
    resolveAuthoringNode,
    type ResolvedAuthoringNode,
  } from './child-locator';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from './document-edit';
  import { editIocHeaderControl, type PeriodFilterMode } from './schema-editor';

  const {
    draft,
    locator,
    busy = false,
    onApplyDraft,
    onMoveChild,
    onDeleteChild,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
    onMoveChild?: (locator: ComponentLocator, toIndex: number) => void;
    onDeleteChild?: (locator: ComponentLocator) => void;
  } = $props();

  const PERIOD_MODES: readonly PeriodFilterMode[] = ['month', 'quarter', 'year', 'last12Months'];
  const isPeriodFilterMode = (val: unknown): val is PeriodFilterMode =>
    typeof val === 'string' && (PERIOD_MODES as readonly string[]).includes(val);

  const asObj = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  const node = $derived.by((): Extract<ResolvedAuthoringNode, { kind: 'header-control' }> | null => {
    const resolved = resolveAuthoringNode(draft.canvasDocument, locator);
    return resolved?.kind === 'header-control' ? resolved : null;
  });

  const controlProps = $derived(asObj(node?.control?.props));
  const linkedFilter = $derived(
    node ? findPageFilter(draft.canvasDocument, node.filterId) : null,
  );

  const periodModes = $derived.by((): PeriodFilterMode[] => {
    const raw = controlProps?.periodModes;
    if (Array.isArray(raw)) {
      return raw.filter(
        (m: unknown): m is PeriodFilterMode =>
          m === 'month' || m === 'quarter' || m === 'year' || m === 'last12Months',
      );
    }
    return ['month', 'quarter', 'year'];
  });

  const periodPrecision = $derived(controlProps?.precision === 'date' ? 'date' : 'month');

  const periodDefaultMode = $derived.by((): PeriodFilterMode => {
    const def = asObj(controlProps?.default);
    const mode = def?.mode;
    return mode === 'quarter' || mode === 'year' || mode === 'last12Months' ? mode : 'month';
  });

  const periodRequired = $derived(controlProps?.required !== false);
  const keyOfficeDefault = $derived(controlProps?.default === true);
  const currencyOptions = $derived.by((): Array<{ value: string; label: string }> => {
    const raw = controlProps?.options;
    if (Array.isArray(raw) && raw.length > 0) {
      const items = raw
        .map(asObj)
        .filter((item): item is Record<string, unknown> => item !== null && typeof item.value === 'string')
        .map((item): { value: string; label: string } => ({
          value: String(item.value),
          label: typeof item.label === 'string' && item.label ? item.label : String(item.value),
        }));
      if (items.length > 0) {
        return items;
      }
    }
    return [
      { value: 'CNY', label: '人民币' },
      { value: 'USD', label: '美元' },
    ];
  });
  const currencyDefault = $derived(
    typeof controlProps?.default === 'string' && controlProps.default
      ? controlProps.default
      : (currencyOptions[0]?.value ?? 'CNY'),
  );
  const filterRequired = $derived(linkedFilter?.required === true);

  const FILTER_TYPE_LABELS: Record<string, string> = {
    dimension: '维度筛选',
    timeRange: '时间区间筛选',
    timePoint: '时间点筛选',
    boolean: '开关筛选',
    number: '数值筛选',
    text: '文本筛选',
  };

  function togglePeriodMode(mode: PeriodFilterMode): void {
    const has = periodModes.includes(mode);
    if (has && periodModes.length <= 1) {
      return;
    }
    const next = has
      ? periodModes.filter((m): boolean => m !== mode)
      : [...periodModes, mode];
    onApplyDraft(editIocHeaderControl(draft, locator, { periodModes: next }));
  }
</script>

{#if node}
  <div class="control-editor" data-testid="ioc-header-control-editor">
    <div class="order-bar">
      <div class="order-copy">
        <span class="order-badge">{node.kindLabel}</span>
        <span class="order-pos">第 {node.index + 1} / {node.count} 位</span>
      </div>
      <div class="order-actions">
        <button
          type="button"
          class="icon-btn"
          aria-label="左移控件"
          title="向左调整顺序"
          disabled={busy || node.index <= 0}
          onclick={(): void => onMoveChild?.(locator, node.index - 1)}
        >←</button>
        <button
          type="button"
          class="icon-btn"
          aria-label="右移控件"
          title="向右调整顺序"
          disabled={busy || node.index >= node.count - 1}
          onclick={(): void => onMoveChild?.(locator, node.index + 1)}
        >→</button>
        {#if onDeleteChild}
          <button
            type="button"
            class="icon-btn danger"
            aria-label="移除控件"
            title="从页头移除此控件"
            disabled={busy}
            onclick={(): void => onDeleteChild?.(locator)}
          >移除</button>
        {/if}
      </div>
    </div>

    {#if node.controlType === 'periodFilter'}
      <div class="field-group">
        <span class="field-label">显示标签</span>
        <Input
          label="控件显示标签"
          value={typeof controlProps?.label === 'string' ? controlProps.label : ''}
          placeholder="默认：统计期间"
          disabled={busy}
          oncommit={(val): void => onApplyDraft(editIocHeaderControl(draft, locator, { label: val }))}
        />
      </div>

      <div class="field-group">
        <span class="field-label">时间精度</span>
        <Select
          label="时间精度"
          value={periodPrecision}
          disabled={busy}
          options={[
            { value: 'month', label: '按月' },
            { value: 'date', label: '按日' },
          ]}
          onchange={(val): void => {
            if (val === 'month' || val === 'date') {
              onApplyDraft(editIocHeaderControl(draft, locator, { precision: val }));
            }
          }}
        />
      </div>

      <div class="field-group">
        <span class="field-label">默认模式</span>
        <Select
          label="默认期间模式"
          value={periodDefaultMode}
          disabled={busy}
          options={[
            { value: 'month', label: '月度' },
            { value: 'quarter', label: '季度' },
            { value: 'year', label: '年度' },
            { value: 'last12Months', label: '近12月' },
          ]}
          onchange={(val): void => {
            if (isPeriodFilterMode(val)) {
              onApplyDraft(editIocHeaderControl(draft, locator, { defaultMode: val }));
            }
          }}
        />
      </div>

      <div class="field-group">
        <span class="field-label">可选期间模式</span>
        <div class="mode-pills" role="group" aria-label="可选期间模式">
          {#each [
            { value: 'month', label: '月' },
            { value: 'quarter', label: '季' },
            { value: 'year', label: '年' },
            { value: 'last12Months', label: '近12月' },
          ] as const as opt (opt.value)}
            <button
              type="button"
              class:active={periodModes.includes(opt.value)}
              aria-pressed={periodModes.includes(opt.value)}
              disabled={busy}
              onclick={(): void => togglePeriodMode(opt.value)}
            >{opt.label}</button>
          {/each}
        </div>
      </div>

      <div class="switch-row">
        <span class="field-label">必填筛选</span>
        <Switch
          label="必填筛选"
          value={periodRequired}
          disabled={busy}
          onchange={(checked): void =>
            onApplyDraft(editIocHeaderControl(draft, locator, { required: checked }))}
        />
      </div>
    {:else if node.controlType === 'keyOfficeFilter'}
      <div class="field-group">
        <span class="field-label">显示标签</span>
        <Input
          label="控件显示标签"
          value={typeof controlProps?.label === 'string' ? controlProps.label : ''}
          placeholder="默认：仅看重点国代"
          disabled={busy}
          oncommit={(val): void => onApplyDraft(editIocHeaderControl(draft, locator, { label: val }))}
        />
      </div>

      <div class="switch-row">
        <span class="field-label">默认仅看重点代表处</span>
        <Switch
          label="默认开启"
          value={keyOfficeDefault}
          disabled={busy}
          onchange={(checked): void =>
            onApplyDraft(editIocHeaderControl(draft, locator, { defaultBoolean: checked }))}
        />
      </div>
    {:else if node.controlType === 'currencyFilter'}
      <div class="field-group">
        <span class="field-label">显示标签</span>
        <Input
          label="币种控件标签"
          value={typeof controlProps?.label === 'string' ? controlProps.label : ''}
          placeholder="默认：币种"
          disabled={busy}
          oncommit={(val): void => onApplyDraft(editIocHeaderControl(draft, locator, { label: val }))}
        />
      </div>

      <div class="field-group">
        <span class="field-label">默认币种</span>
        <Select
          label="默认币种"
          value={currencyDefault}
          options={currencyOptions}
          disabled={busy}
          onchange={(val): void => {
            if (typeof val === 'string') {
              onApplyDraft(editIocHeaderControl(draft, locator, { defaultCurrency: val }));
            }
          }}
        />
      </div>
    {:else if node.controlType === 'regionFilter'}
      <div class="info-card">
        <b>代表处区域层级</b>
        <p>区域树与下钻导航由 IOC 页面协议统一托管，可在此调整控件在顶栏的展示顺序或从页头移除。</p>
      </div>
    {:else}
      <div class="field-group">
        <span class="field-label">筛选器标题</span>
        <Input
          label="筛选器标题"
          value={typeof linkedFilter?.label === 'string' ? linkedFilter.label : ''}
          placeholder={node.filterId}
          disabled={busy || !linkedFilter}
          oncommit={(val): void => onApplyDraft(editIocHeaderControl(draft, locator, { label: val }))}
        />
      </div>

      {#if linkedFilter}
        {#if linkedFilter.type === 'timeRange' || linkedFilter.type === 'timePoint'}
          <div class="switch-row">
            <span class="field-label">必填筛选</span>
            <Switch
              label="必填筛选"
              value={filterRequired}
              disabled={busy}
              onchange={(checked): void =>
                onApplyDraft(editIocHeaderControl(draft, locator, { required: checked }))}
            />
          </div>
        {/if}

        <div class="meta-card">
          <span>关联筛选 ID：<code>{node.filterId}</code></span>
          <span>类型：{FILTER_TYPE_LABELS[String(linkedFilter.type ?? '')] ?? String(linkedFilter.type ?? '')}</span>
        </div>
      {:else}
        <div class="info-card">
          <b>未找到关联筛选器定义</b>
          <p>当前控件引用的筛选器 ID 为 <code>{node.filterId}</code>。</p>
        </div>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .control-editor {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .order-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 6px;
    background: #f6f7f9;
  }
  .order-copy {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .order-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: #eef4ff;
    color: #1476ff;
    font-size: 11px;
    font-weight: 500;
  }
  .order-pos {
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
    font-variant-numeric: tabular-nums;
  }
  .order-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .icon-btn {
    height: 24px;
    min-width: 24px;
    padding: 0 6px;
    border: 1px solid #e2e5ea;
    border-radius: 4px;
    background: #ffffff;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .icon-btn:hover:not(:disabled) {
    background: #f0f2f5;
    color: var(--tv-color-text, #191919);
  }
  .icon-btn.danger:hover:not(:disabled) {
    border-color: #f3c4c4;
    background: #fff5f5;
    color: #c7000b;
  }
  .icon-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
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
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 30px;
  }
  .mode-pills {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .mode-pills button {
    height: 28px;
    border: 1px solid #e2e5ea;
    border-radius: 6px;
    background: #f6f7f9;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .mode-pills button.active {
    border-color: #1476ff;
    background: #eef4ff;
    color: #1476ff;
    font-weight: 500;
  }
  .info-card,
  .meta-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px;
    border-radius: 6px;
    background: #f6f7f9;
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.5;
  }
  .info-card b {
    color: var(--tv-color-text, #191919);
    font-weight: 500;
  }
  .info-card p {
    margin: 0;
  }
  .meta-card code,
  .info-card code {
    padding: 1px 4px;
    border-radius: 3px;
    background: rgba(25, 25, 25, 0.06);
    font-size: 11px;
  }
</style>
