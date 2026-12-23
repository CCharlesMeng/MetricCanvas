<script lang="ts">
  import { Input, Select, Switch } from '@metriccanvas/ui';
  import ToolAction from '../../ToolAction.svelte';
  import ComponentProperties from './ComponentProperties.svelte';
  import ConditionProperties from './ConditionProperties.svelte';
  import IocHeaderEditor from './IocHeaderEditor.svelte';
  import type { ComponentEditorSpec } from './component-editor-registry';
  import type { ComponentCandidate } from './component-selection';
  import type { ConditionFilter } from './condition-editor';
  import {
    readCanvasComponentProps,
    type CanvasAuthoringDraft,
    type ComponentLocator,
    type DocumentEditResult,
  } from './document-edit';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import {
    editTabLabel,
    moveTabItem,
    type ComplexFallbackItem,
    type SchemaScalarField,
  } from './schema-editor';

  const {
    spec,
    componentType,
    dateDraft,
    selected,
    selectedSpan,
    selectedColumnCount,
    candidates,
    properties,
    extraScalars,
    conditionControls,
    complexFallbacks,
    filters,
    busy = false,
    onSelectType,
    onEdit,
    onPropertyEdit,
    onApplyDraft,
    onCommitScalar,
  }: {
    spec: ComponentEditorSpec | null;
    componentType: string;
    dateDraft: CanvasAuthoringDraft | null;
    selected: ComponentLocator;
    selectedSpan: number | null;
    selectedColumnCount: number;
    candidates: ComponentCandidate[];
    properties: PropertyControl[];
    extraScalars: SchemaScalarField[];
    conditionControls: PropertyControl[];
    complexFallbacks: ComplexFallbackItem[];
    filters: ConditionFilter[];
    busy?: boolean;
    onSelectType: (type: ComponentCandidate['type']) => void;
    onEdit: (edit: { title?: string; span?: number }) => void;
    onPropertyEdit?: (edit: PropertyEdit) => string | void;
    onApplyDraft?: (result: DocumentEditResult) => void;
    onCommitScalar: (key: string, value: unknown) => void;
  } = $props();

  let subView = $state<'main' | 'conditions' | 'protected' | 'pinned'>('main');

  $effect((): void => {
    void selected.componentId;
    subView = 'main';
  });

  function gcd(a: number, b: number): number {
    return b === 0 ? a : gcd(b, a % b);
  }

  function formatWidthPresetLabel(span: number, total: number): string {
    if (span >= total) {
      return '整行';
    }
    const d = gcd(span, total);
    return `${span / d}/${total / d}`;
  }

  const widthPresets = $derived([
    ...new Set([
      Math.max(1, Math.round(selectedColumnCount / 4)),
      Math.max(1, Math.round(selectedColumnCount / 3)),
      Math.max(1, Math.round(selectedColumnCount / 2)),
      selectedColumnCount,
    ]),
  ]);

  const availableCandidates = $derived(candidates.filter((c): boolean => c.ok));
  const unavailableCandidates = $derived(candidates.filter((c): boolean => !c.ok));
  const currentCandidate = $derived(
    candidates.find((c): boolean => c.type === componentType),
  );
  const pinnedControl = $derived(
    properties.find((p): boolean => p.target.kind === 'table-pinned') ?? null,
  );
  const configuredConditionCount = $derived(
    conditionControls.filter((c): boolean => c.value !== undefined).length,
  );
  const canResize = $derived((spec?.resizable ?? true) && selectedSpan !== null);
  const hasFooterDrills = $derived(
    conditionControls.length > 0 || complexFallbacks.length > 0 || pinnedControl !== null,
  );
  const tabEntries = $derived.by(
    (): Array<{ id: string; index: number; label: string; dynamic: boolean }> => {
      if (componentType !== 'tabContainer' || !dateDraft) {
        return [];
      }
      const rawTabs = readCanvasComponentProps(dateDraft, selected)?.tabs;
      if (!Array.isArray(rawTabs)) {
        return [];
      }
      return rawTabs.map((item: unknown, index) => {
        const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return {
          id: typeof rec.id === 'string' ? rec.id : String(index),
          index,
          label: typeof rec.label === 'string' ? rec.label : '',
          dynamic: rec.label !== undefined && typeof rec.label !== 'string',
        };
      });
    },
  );
</script>

{#if subView === 'conditions'}
  <div class="drill-view">
    <button
      type="button"
      class="drill-back"
      disabled={busy}
      onclick={(): void => {
        subView = 'main';
      }}
    >
      <span>‹</span>
      <span>返回样式</span>
    </button>
    {#if onPropertyEdit}
      <ConditionProperties controls={conditionControls} {filters} {busy} onEdit={onPropertyEdit} />
    {/if}
  </div>
{:else if subView === 'protected'}
  <div class="drill-view">
    <button
      type="button"
      class="drill-back"
      disabled={busy}
      onclick={(): void => {
        subView = 'main';
      }}
    >
      <span>‹</span>
      <span>返回样式</span>
    </button>
    <p class="sub-hint">以下已配置的高级结构在修改常规属性时会原样无损保留。</p>
    <div class="protected-list">
      {#each complexFallbacks as item (item.key)}
        <div class="protected-row">
          <span class="dot" aria-hidden="true"></span>
          <div class="protected-copy">
            <b>{item.label}</b>
            <span>{item.summary}</span>
          </div>
        </div>
      {/each}
    </div>
  </div>
{:else if subView === 'pinned' && pinnedControl && onPropertyEdit}
  <div class="drill-view">
    <button
      type="button"
      class="drill-back"
      disabled={busy}
      onclick={(): void => {
        subView = 'main';
      }}
    >
      <span>‹</span>
      <span>返回样式</span>
    </button>
    <ComponentProperties
      controls={[pinnedControl]}
      {filters}
      {busy}
      hideConditions
      onEdit={onPropertyEdit}
    />
  </div>
{:else}
  <div class="style-tab">
    {#if componentType === 'iocHeader' && dateDraft && onApplyDraft}
      <IocHeaderEditor draft={dateDraft} locator={selected} section="style" {busy} {onApplyDraft} />
    {/if}

    {#if candidates.length > 0}
      <div class="field-group">
        <span class="field-label">展示形态</span>
        <Select
          label="组件形态"
          value={componentType}
          disabled={busy}
          options={[
            ...(currentCandidate && !currentCandidate.ok
              ? [
                  {
                    value: currentCandidate.type,
                    label: `${currentCandidate.label} · 当前形态`,
                    disabled: true,
                  },
                ]
              : []),
            ...availableCandidates.map((candidate): { value: ComponentCandidate['type']; label: string } => ({
              value: candidate.type,
              label: candidate.label + (candidate.recommended ? ' · 推荐' : ''),
            })),
          ]}
          onchange={(value): void => {
            const candidate = availableCandidates.find((item): boolean => item.type === value);
            if (candidate) {
              onSelectType(candidate.type);
            }
          }}
        />
      </div>
      {#if unavailableCandidates.length > 0}
        <details class="muted-details">
          <summary>其他不可用形态（{unavailableCandidates.length}）</summary>
          <ul>
            {#each unavailableCandidates as candidate (candidate.type)}
              <li><b>{candidate.label}</b>：{#each candidate.reasons as reason}{reason} {/each}</li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}

    {#if tabEntries.length > 0 && dateDraft && onApplyDraft}
      <div class="section-block">
        <h6 class="block-heading">页签标题与顺序（{tabEntries.length}）</h6>
        <div class="tab-label-list">
          {#each tabEntries as tab (tab.id)}
            <div class="tab-label-row">
              <div class="tab-label-input">
                <Input
                  label={`页签 ${tab.index + 1} 标题`}
                  value={tab.label}
                  placeholder={tab.dynamic ? '动态页签标题' : `页签 ${tab.index + 1}`}
                  disabled={busy}
                  oncommit={(val): void => onApplyDraft(editTabLabel(dateDraft, selected, tab.index, val))}
                />
              </div>
              <div class="tab-moves">
                <button
                  type="button"
                  class="move-btn"
                  aria-label={`上移页签 ${tab.index + 1}`}
                  disabled={busy || tab.index === 0}
                  onclick={(): void =>
                    onApplyDraft(moveTabItem(dateDraft, selected, tab.index, tab.index - 1))}
                >↑</button>
                <button
                  type="button"
                  class="move-btn"
                  aria-label={`下移页签 ${tab.index + 1}`}
                  disabled={busy || tab.index >= tabEntries.length - 1}
                  onclick={(): void =>
                    onApplyDraft(moveTabItem(dateDraft, selected, tab.index, tab.index + 1))}
                >↓</button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    {#if onPropertyEdit}
      <ComponentProperties
        controls={properties}
        {filters}
        {busy}
        hideTableColumns={componentType === 'table'}
        hideTablePinned={componentType === 'table'}
        hideChartSeries={componentType === 'barChart' || componentType === 'lineChart' || componentType === 'pieChart' || componentType === 'gauge' || componentType === 'mapChart'}
        hideMetricRows={componentType === 'metricCard'}
        hideConditions
        onEdit={onPropertyEdit}
      />
    {/if}

    {#if extraScalars.length > 0 && dateDraft && onApplyDraft}
      <div class="extra-scalars">
        {#each extraScalars as field (field.key)}
          {#if field.kind === 'boolean'}
            <div class="switch-row">
              <span class="field-label">{field.label}</span>
              <Switch
                label={field.label}
                value={field.value === true}
                disabled={busy}
                onchange={(checked): void => onCommitScalar(field.key, checked)}
              />
            </div>
          {:else if field.kind === 'choice'}
            <div class="field-group">
              <span class="field-label">{field.label}</span>
              <Select
                label={field.label}
                value={typeof field.value === 'string' ? field.value : ''}
                disabled={busy}
                options={[{ value: '', label: '默认' }, ...(field.choices ?? [])]}
                onchange={(val): void => onCommitScalar(field.key, val === '' ? undefined : val)}
              />
            </div>
          {:else if field.kind === 'number'}
            <div class="field-group">
              <span class="field-label">{field.label}</span>
              <Input
                label={field.label}
                type="number"
                value={typeof field.value === 'number' ? String(field.value) : ''}
                placeholder="默认"
                disabled={busy}
                oncommit={(val): void =>
                  onCommitScalar(field.key, val.trim() === '' ? undefined : Number(val))}
              />
            </div>
          {:else}
            <div class="field-group">
              <span class="field-label">{field.label}</span>
              <Input
                label={field.label}
                value={typeof field.value === 'string' ? field.value : ''}
                placeholder="默认"
                disabled={busy}
                oncommit={(val): void =>
                  onCommitScalar(field.key, val.trim() === '' ? undefined : val.trim())}
              />
            </div>
          {/if}
        {/each}
      </div>
    {/if}

    {#if canResize && selectedSpan !== null}
      {@const currentSpan = selectedSpan}
      <div class="section-block">
        <h6 class="block-heading">布局宽度</h6>
        <div class="field-group">
          <span class="field-label">常用占宽</span>
          <div class="width-presets" role="group" aria-label="常用组件宽度">
            {#each widthPresets as span}
              <button
                type="button"
                class:active={selectedSpan === span}
                aria-pressed={selectedSpan === span}
                disabled={busy}
                onclick={(): void => onEdit({ span })}
              >{formatWidthPresetLabel(span, selectedColumnCount)}</button>
            {/each}
          </div>
        </div>
        <div class="stepper-row">
          <span class="field-label">微调列宽</span>
          <div class="span-stepper">
            <ToolAction
              icon="minus"
              iconOnly
              ariaLabel="缩小组件"
              disabled={busy || selectedSpan <= 1}
              onclick={(): void => onEdit({ span: currentSpan - 1 })}
            />
            <b>{selectedSpan}/{selectedColumnCount}</b>
            <ToolAction
              icon="plus"
              iconOnly
              ariaLabel="加宽组件"
              disabled={busy || selectedSpan >= selectedColumnCount}
              onclick={(): void => onEdit({ span: currentSpan + 1 })}
            />
          </div>
        </div>
      </div>
    {/if}

    {#if hasFooterDrills}
      <div class="section-block footer-drills">
        <h6 class="block-heading">条件与保留配置</h6>
        {#if conditionControls.length > 0 && onPropertyEdit}
          <button
            type="button"
            class="drill-row"
            disabled={busy}
            onclick={(): void => {
              subView = 'conditions';
            }}
          >
            <span>显示条件</span>
            <span class="drill-meta">
              {configuredConditionCount > 0 ? `已设 ${configuredConditionCount} 项` : '未设置'} ›
            </span>
          </button>
        {/if}

        {#if pinnedControl && onPropertyEdit}
          <button
            type="button"
            class="drill-row"
            disabled={busy}
            onclick={(): void => {
              subView = 'pinned';
            }}
          >
            <span>置顶汇总行</span>
            <span class="drill-meta">{pinnedControl.value ? '已配置' : '未配置'} ›</span>
          </button>
        {/if}

        {#if complexFallbacks.length > 0}
          <button
            type="button"
            class="drill-row"
            disabled={busy}
            onclick={(): void => {
              subView = 'protected';
            }}
          >
            <span>已保留配置</span>
            <span class="drill-meta">{complexFallbacks.length} 项 ›</span>
          </button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .style-tab,
  .drill-view,
  .extra-scalars {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .switch-row,
  .stepper-row {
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
  .section-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 2px;
    padding-top: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .block-heading {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .tab-label-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tab-label-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tab-label-input {
    flex: 1;
    min-width: 0;
  }
  .tab-moves {
    display: inline-flex;
    gap: 2px;
    flex: none;
  }
  .move-btn {
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid #e2e5ea;
    border-radius: 4px;
    background: #ffffff;
    color: var(--tv-color-text-secondary, #595959);
    font-size: 12px;
    cursor: pointer;
  }
  .move-btn:hover:not(:disabled) {
    background: #f4f5f7;
    color: var(--tv-color-text, #191919);
  }
  .move-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .width-presets {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: #f2f3f5;
  }
  .width-presets button {
    height: 26px;
    padding: 0 4px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
  }
  .width-presets button.active {
    background: var(--surface, #ffffff);
    color: var(--tv-color-text, #191919);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .span-stepper {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }
  .span-stepper b {
    min-width: 36px;
    text-align: center;
    font-size: var(--tv-font-size-sm, 12px);
    font-variant-numeric: tabular-nums;
    color: var(--tv-color-text, #191919);
  }
  .footer-drills {
    gap: 4px;
  }
  .drill-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: calc(100% + 12px);
    margin: 0 -6px;
    padding: 7px 6px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--tv-color-text, #191919);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
    transition: background 0.12s ease;
  }
  .drill-row:hover:not(:disabled) {
    background: #f4f5f7;
  }
  .drill-meta {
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
  .sub-hint {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.5;
  }
  .protected-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .protected-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .dot {
    width: 6px;
    height: 6px;
    margin-top: 6px;
    border-radius: 999px;
    background: var(--tv-color-success-icon, #5cb300);
    flex: none;
  }
  .protected-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .protected-copy b {
    color: var(--tv-color-text, #191919);
    font-weight: 500;
  }
  .protected-copy span {
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.4;
  }
  .muted-details {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .muted-details ul {
    margin: 6px 0 0;
    padding-left: 16px;
    display: grid;
    gap: 4px;
  }
</style>
